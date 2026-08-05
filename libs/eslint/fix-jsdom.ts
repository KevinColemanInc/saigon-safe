import BaseJSDOMEnvironment from "@jest/environment-jsdom-abstract";
import * as jsdom from "jsdom";

export default class FixJSDOMEnvironment extends BaseJSDOMEnvironment {
  constructor(
    ...args: ConstructorParameters<typeof BaseJSDOMEnvironment> extends [
      infer Config,
      infer Context,
      typeof jsdom,
    ]
      ? [Config, Context]
      : never
  ) {
    super(args[0], args[1], jsdom);

    // FIXME https://github.com/jsdom/jsdom/issues/3363
    this.global.structuredClone = structuredClone;
  }
}
