/**
 * Custom assertion helpers for AxioDB tests
 */

export class AssertionError extends Error {
  public readonly expected: unknown;
  public readonly actual: unknown;

  constructor(message: string, expected: unknown, actual: unknown) {
    super(message);
    this.name = 'AssertionError';
    this.expected = expected;
    this.actual = actual;
  }
}

interface StatusResponse {
  status?: unknown;
}

function isStatusResponse(value: unknown): value is StatusResponse {
  return typeof value === 'object' && value !== null;
}

export const assert = {
  /**
   * Assert that a value is truthy
   */
  ok(value: unknown, message = 'Expected value to be truthy'): void {
    if (!value) {
      throw new AssertionError(message, 'truthy', value);
    }
  },

  /**
   * Assert strict equality
   */
  equal(actual: unknown, expected: unknown, message?: string): void {
    if (actual !== expected) {
      throw new AssertionError(
        message || `Expected ${String(expected)}, got ${String(actual)}`,
        expected,
        actual
      );
    }
  },

  /**
   * Assert deep equality for objects/arrays
   */
  deepEqual(actual: unknown, expected: unknown, message?: string): void {
    const actualStr = JSON.stringify(actual);
    const expectedStr = JSON.stringify(expected);
    if (actualStr !== expectedStr) {
      throw new AssertionError(
        message || 'Objects are not equal',
        expected,
        actual
      );
    }
  },

  /**
   * Assert that a value is not undefined or null
   */
  exists(value: unknown, message = 'Expected value to exist'): void {
    if (value === undefined || value === null) {
      throw new AssertionError(message, 'defined value', value);
    }
  },

  /**
   * Assert that an array has a specific length
   */
  lengthOf(arr: unknown, length: number, message?: string): void {
    if (!Array.isArray(arr)) {
      throw new AssertionError('Expected an array', 'array', typeof arr);
    }
    if (arr.length !== length) {
      throw new AssertionError(
        message || `Expected array length ${length}, got ${arr.length}`,
        length,
        arr.length
      );
    }
  },

  /**
   * Assert that a value is greater than another
   */
  isAbove(actual: number, expected: number, message?: string): void {
    if (actual <= expected) {
      throw new AssertionError(
        message || `Expected ${actual} to be above ${expected}`,
        `> ${expected}`,
        actual
      );
    }
  },

  /**
   * Assert that a value is less than another
   */
  isBelow(actual: number, expected: number, message?: string): void {
    if (actual >= expected) {
      throw new AssertionError(
        message || `Expected ${actual} to be below ${expected}`,
        `< ${expected}`,
        actual
      );
    }
  },

  /**
   * Assert that a function throws an error
   */
  async throws(
    fn: () => unknown | Promise<unknown>,
    expectedMessage?: string,
    message?: string
  ): Promise<void> {
    try {
      await fn();
      throw new AssertionError(
        message || 'Expected function to throw',
        'error thrown',
        'no error'
      );
    } catch (error: unknown) {
      if (error instanceof AssertionError) throw error;
      const errMsg = error instanceof Error ? error.message : String(error);
      if (expectedMessage && !errMsg.includes(expectedMessage)) {
        throw new AssertionError(
          message || `Expected error message to include "${expectedMessage}"`,
          expectedMessage,
          errMsg
        );
      }
    }
  },

  /**
   * Assert that an array includes a value
   */
  includes<T>(arr: readonly T[], value: T, message?: string): void {
    if (!arr.includes(value)) {
      throw new AssertionError(
        message || `Expected array to include ${String(value)}`,
        value,
        arr
      );
    }
  },

  /**
   * Assert that an object has a property
   */
  hasProperty(obj: object, prop: string, message?: string): void {
    if (!(prop in obj)) {
      throw new AssertionError(
        message || `Expected object to have property "${prop}"`,
        prop,
        Object.keys(obj)
      );
    }
  },

  /**
   * Assert that a response is successful (AxioDB specific)
   */
  isSuccess(response: unknown, message = 'Expected successful response'): void {
    if (!isStatusResponse(response) || response.status !== true) {
      throw new AssertionError(
        message,
        { status: true },
        response
      );
    }
  },

  /**
   * Assert that a response is an error (AxioDB specific)
   */
  isError(response: unknown, message = 'Expected error response'): void {
    if (!isStatusResponse(response) || response.status !== false) {
      throw new AssertionError(
        message,
        { status: false },
        response
      );
    }
  },

  /**
   * Assert performance - execution time is within threshold
   */
  performanceWithin(durationMs: number, maxMs: number, message?: string): void {
    if (durationMs > maxMs) {
      throw new AssertionError(
        message || `Expected execution within ${maxMs}ms, took ${durationMs}ms`,
        `<= ${maxMs}ms`,
        `${durationMs}ms`
      );
    }
  }
};
