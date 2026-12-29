// Put in front of dist/quarto-sync.js (see entry-sync.js): inside that bundle
// these stand in for the globals of the same name. Callbacks go into a queue,
// in the order the standard asks for, until runCallbacks() runs them.

const callbacks = [];
const queueMicrotask = (callback) => void callbacks.push(callback);
function runCallbacks() {
  while (callbacks.length) callbacks.shift()();
}

class Promise {
  constructor(executor) {
    this.state = "pending";
    this.value = undefined;
    this.waiting = [];
    this.run(executor);
  }
  /** Call `executor(resolve, reject)`; only the first of the two counts. */
  run(executor) {
    let done = false;
    const once = (fn) => (value) => {
      if (done) return;
      done = true;
      fn(value);
    };
    const reject = once((error) => this.settle("rejected", error));
    try {
      executor(once((value) => this.resolve(value)), reject);
    } catch (error) {
      reject(error);
    }
  }
  resolve(value) {
    if (value === this) return this.settle("rejected", new TypeError("a promise can't resolve to itself"));
    let then;
    try {
      then = value !== null && (typeof value === "object" || typeof value === "function") ? value.then : undefined;
    } catch (error) {
      return this.settle("rejected", error);
    }
    if (typeof then !== "function") return this.settle("fulfilled", value);
    queueMicrotask(() => this.run((resolve, reject) => then.call(value, resolve, reject)));
  }
  settle(state, value) {
    this.state = state;
    this.value = value;
    this.waiting.forEach(queueMicrotask);
    this.waiting = [];
  }
  then(onFulfilled, onRejected) {
    return new Promise((resolve, reject) => {
      const react = () => {
        const handler = this.state === "fulfilled" ? onFulfilled : onRejected;
        try {
          if (typeof handler === "function") resolve(handler(this.value));
          else if (this.state === "fulfilled") resolve(this.value);
          else reject(this.value);
        } catch (error) {
          reject(error);
        }
      };
      if (this.state === "pending") this.waiting.push(react);
      else queueMicrotask(react);
    });
  }
  catch(onRejected) {
    return this.then(undefined, onRejected);
  }
  static resolve(value) {
    return value instanceof Promise ? value : new Promise((resolve) => resolve(value));
  }
  static reject(error) {
    return new Promise((_, reject) => reject(error));
  }
}
