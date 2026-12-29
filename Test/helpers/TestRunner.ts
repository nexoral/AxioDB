/**
 * TestRunner - Base class for all test modules
 * Provides common test utilities, timing, and result tracking
 */

interface TestTiming {
  description: string;
  duration: number;
}

interface TestFailure {
  description: string;
  error: string;
  duration: number;
}

interface TestResults {
  passed: number;
  failed: number;
  skipped: number;
  total: number;
  failures: TestFailure[];
  timings: TestTiming[];
}

interface TestOptions {
  skip?: boolean;
  timeout?: number;
}

interface SuiteResults extends TestResults {
  suiteDuration: number;
}

type LogType = 'info' | 'success' | 'error' | 'warning' | 'gray';

function formatErrorMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }
  return String(error);
}

class TestRunner {
  protected suiteName: string;
  protected testResults: TestResults;

  protected colors = {
    reset: '\x1b[0m',
    bright: '\x1b[1m',
    red: '\x1b[31m',
    green: '\x1b[32m',
    yellow: '\x1b[33m',
    blue: '\x1b[36m',
    gray: '\x1b[90m'
  };

  constructor(suiteName: string) {
    this.suiteName = suiteName;
    this.testResults = {
      passed: 0,
      failed: 0,
      skipped: 0,
      total: 0,
      failures: [],
      timings: []
    };
  }

  protected log(message: string, type: LogType = 'info'): void {
    const colorMap: Record<LogType, string> = {
      info: this.colors.blue,
      success: this.colors.green,
      error: this.colors.red,
      warning: this.colors.yellow,
      gray: this.colors.gray
    };
    const color = colorMap[type] || this.colors.reset;
    console.log(`${color}${message}${this.colors.reset}`);
  }

  async test(
    description: string,
    testFn: () => unknown | Promise<unknown>,
    options: TestOptions = {}
  ): Promise<void> {
    const { skip = false, timeout = 30000 } = options;
    this.testResults.total++;

    if (skip) {
      this.testResults.skipped++;
      this.log(`  ⏭️  SKIPPED: ${description}`, 'warning');
      return;
    }

    const startTime = Date.now();
    console.log(`\n  🧪 ${description}`);

    try {
      const timeoutPromise = new Promise<never>((_, reject) => {
        setTimeout(() => reject(new Error(`Test timeout after ${timeout}ms`)), timeout);
      });

      await Promise.race([Promise.resolve().then(() => testFn()), timeoutPromise]);

      const duration = Date.now() - startTime;
      this.testResults.passed++;
      this.testResults.timings.push({ description, duration });
      this.log(`     ✅ PASSED (${duration}ms)`, 'success');
    } catch (error: unknown) {
      const duration = Date.now() - startTime;
      const message = formatErrorMessage(error);
      this.testResults.failed++;
      this.testResults.failures.push({
        description,
        error: message,
        duration
      });
      this.log(`     ❌ FAILED (${duration}ms): ${message}`, 'error');
    }
  }

  async describe(groupName: string, testsFn: () => void | Promise<void>): Promise<void> {
    console.log(`\n${this.colors.bright}📂 ${groupName}${this.colors.reset}`);
    await testsFn();
  }

  async setUp(): Promise<void> {
    // Override in subclass
  }

  async tearDown(): Promise<void> {
    // Override in subclass
  }

  async runTests(): Promise<void> {
    throw new Error('runTests() must be implemented by subclass');
  }

  async run(): Promise<SuiteResults> {
    console.log('\n' + '═'.repeat(60));
    console.log(`${this.colors.bright}🚀 ${this.suiteName}${this.colors.reset}`);
    console.log('═'.repeat(60));

    const suiteStartTime = Date.now();

    try {
      await this.setUp();
      await this.runTests();
    } catch (error: unknown) {
      const message = formatErrorMessage(error);
      this.testResults.total++;
      this.testResults.failed++;
      this.testResults.failures.push({
        description: 'Suite setup/execution',
        error: message,
        duration: Date.now() - suiteStartTime
      });
      this.log(`Suite error: ${message}`, 'error');
    } finally {
      try {
        await this.tearDown();
      } catch (error: unknown) {
        this.log(`Teardown error: ${formatErrorMessage(error)}`, 'warning');
      }
    }

    const suiteDuration = Date.now() - suiteStartTime;
    return { ...this.testResults, suiteDuration };
  }

  getResults(): TestResults {
    return this.testResults;
  }

  printResults(): void {
    console.log('\n' + '─'.repeat(60));
    console.log(`${this.colors.bright}📊 ${this.suiteName} Results${this.colors.reset}`);
    console.log('─'.repeat(60));

    console.log(`  Total:   ${this.testResults.total}`);
    this.log(`  Passed:  ${this.testResults.passed}`, 'success');
    if (this.testResults.failed > 0) {
      this.log(`  Failed:  ${this.testResults.failed}`, 'error');
    }
    if (this.testResults.skipped > 0) {
      this.log(`  Skipped: ${this.testResults.skipped}`, 'warning');
    }

    const rate = this.testResults.total > 0
      ? ((this.testResults.passed / this.testResults.total) * 100).toFixed(1)
      : '0';
    console.log(`  Rate:    ${rate}%`);

    if (this.testResults.failures.length > 0) {
      console.log('\n  Failures:');
      this.testResults.failures.forEach((f, i) => {
        this.log(`    ${i + 1}. ${f.description}`, 'error');
        this.log(`       ${f.error}`, 'gray');
      });
    }
  }
}

export = TestRunner;
