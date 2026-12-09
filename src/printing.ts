/** What a token reads as wherever an object of this package is printed. */
export const REDACTED = "[redacted]";
/** The method `console.log` and `util.inspect` call to print an object. */
export const INSPECT = Symbol.for("nodejs.util.inspect.custom");
