type BrowserSuppressedErrorConstructor = new (
  error: unknown,
  suppressed: unknown,
  message?: string,
) => Error & {
  error: unknown;
  suppressed: unknown;
};

const symbolConstructor = Symbol as SymbolConstructor & {
  dispose?: symbol;
  asyncDispose?: symbol;
};

if (symbolConstructor.dispose == null) {
  Object.defineProperty(symbolConstructor, "dispose", {
    value: Symbol("Symbol.dispose"),
    configurable: false,
    enumerable: false,
    writable: false,
  });
}

if (symbolConstructor.asyncDispose == null) {
  Object.defineProperty(symbolConstructor, "asyncDispose", {
    value: Symbol("Symbol.asyncDispose"),
    configurable: false,
    enumerable: false,
    writable: false,
  });
}

const globalWithSuppressedError = globalThis as typeof globalThis & {
  SuppressedError?: BrowserSuppressedErrorConstructor;
};

if (globalWithSuppressedError.SuppressedError == null) {
  class BrowserSuppressedError extends Error {
    error: unknown;
    suppressed: unknown;

    constructor(error: unknown, suppressed: unknown, message = "An error was suppressed.") {
      super(message);
      this.name = "SuppressedError";
      this.error = error;
      this.suppressed = suppressed;
    }
  }

  Object.defineProperty(globalWithSuppressedError, "SuppressedError", {
    value: BrowserSuppressedError,
    configurable: true,
    enumerable: false,
    writable: true,
  });
}
