import { spawn } from 'child_process';
import * as path from 'path';

/**
 * AxioDB Test Suite Runner
 *
 * Due to AxioDB singleton pattern, tests must run in separate processes.
 *
 * Usage:
 *   npm run node-test                 # Run all tests under Node (sequentially in child processes)
 *   npm run bun-test                  # Run all tests under Bun (sequentially in child processes)
 *   npm run node-test crud            # Run only CRUD tests
 *   npm run bun-test crud             # Run only CRUD tests in Bun
 *   npm run node-test transaction     # Run only transaction tests
 *   npm run node-test read            # Run only read optimization tests
 *   npm run node-test auth            # Run only GUI RBAC tests
 *   npm run node-test tcp-auth        # Run only TCP (AxioDBCloud) RBAC tests
 *   npm run node-test tcp-noauth      # Run only TCP zero-auth backward-compat tests
 *   npm run node-test tcp-tls         # Run only TCP TLS tests
 *   npm run node-test crash-recovery  # Run only real-SIGKILL crash-recovery tests
 *   npm run node-test mcp-confirm     # Run only MCP destructive-tool confirmation tests
 *   npm run node-test cache-options   # Run only InMemoryCache option/instance tests
 */

interface SuiteRunResult {
  name: string;
  exitCode: number | null;
  duration: number;
}

interface AggregatedResults {
  passed: number;
  failed: number;
  suites: SuiteRunResult[];
  startTime: number;
}

const colors = {
  reset: '\x1b[0m',
  bright: '\x1b[1m',
  red: '\x1b[31m',
  green: '\x1b[32m',
  yellow: '\x1b[33m',
  blue: '\x1b[36m',
  gray: '\x1b[90m'
} as const;

const testModules: Record<string, string> = {
  crud: './modules/crud.test.js',
  transaction: './modules/transaction.test.js',
  read: './modules/read.test.js',
  aggregation: './modules/aggregation.test.js',
  auth: './modules/auth.test.js',
  'http-api': './modules/http-api.test.js',
  'tcp-auth': './modules/tcp-auth.test.js',
  'tcp-noauth': './modules/tcp-noauth.test.js',
  'tcp-transaction': './modules/tcp-transaction.test.js',
  'tcp-tls': './modules/tcp-tls.test.js',
  'crash-recovery': './modules/crash-recovery.test.js',
  'mcp-confirm': './modules/mcp-confirm.test.js',
  'mcp-functional': './modules/mcp-functional.test.js',
  'cache-options': './modules/cache-options.test.js'
};

function runTestModule(name: string, modulePath: string): Promise<SuiteRunResult> {
  return new Promise((resolve) => {
    const startTime = Date.now();
    const absModulePath = path.resolve(__dirname, modulePath);
    const runnerCode = `
      const TestClass = require(${JSON.stringify(absModulePath)});
      const suite = new TestClass();
      suite.run().then(results => {
        suite.printResults();
        process.exit(results.failed > 0 ? 1 : 0);
      }).catch(err => {
        console.error('Suite error:', err.message);
        process.exit(1);
      });
    `;

    const isBun = Boolean((process.versions as Record<string, string | undefined>).bun);
    const runtime = isBun ? 'bun' : (process.execPath || 'node');
    const noProxyList = 'localhost,127.0.0.1,::1';
    const child = spawn(runtime, ['-e', runnerCode], {
      cwd: path.join(__dirname, '../..'),
      stdio: 'inherit',
      env: isBun
        ? {
            ...process.env,
            NO_PROXY: process.env.NO_PROXY ? `${process.env.NO_PROXY},${noProxyList}` : noProxyList,
            no_proxy: process.env.no_proxy ? `${process.env.no_proxy},${noProxyList}` : noProxyList
          }
        : process.env
    });

    child.on('close', (code) => {
      resolve({
        name,
        exitCode: code,
        duration: Date.now() - startTime
      });
    });
  });
}

function printFinalSummary(results: AggregatedResults, duration: number): void {
  console.log('\n' + '═'.repeat(70));
  console.log(`${colors.bright}   FINAL SUMMARY${colors.reset}`);
  console.log('═'.repeat(70));

  results.suites.forEach((suite) => {
    const status = suite.exitCode === 0
      ? `${colors.green}✓ PASSED${colors.reset}`
      : `${colors.red}✗ FAILED${colors.reset}`;
    console.log(`   ${suite.name}: ${status} (${suite.duration}ms)`);
  });

  console.log('\n   ' + '─'.repeat(50));
  console.log(`   ${colors.bright}Suites Passed:${colors.reset}  ${results.passed}/${results.suites.length}`);
  console.log(`   ${colors.bright}Total Duration:${colors.reset} ${duration}ms`);

  console.log('\n' + '═'.repeat(70));

  if (results.failed === 0) {
    console.log(`${colors.green}${colors.bright}   🎉 ALL TEST SUITES PASSED!${colors.reset}`);
  } else {
    console.log(`${colors.red}${colors.bright}   ⚠️  ${results.failed} SUITE(S) FAILED${colors.reset}`);
  }

  console.log('═'.repeat(70) + '\n');
}

async function runAllTests(): Promise<void> {
  const args = process.argv.slice(2);
  const specificSuite = args[0]?.toLowerCase();

  console.log('\n' + '═'.repeat(70));
  console.log(`${colors.bright}${colors.blue}   AxioDB Complete Test Suite${colors.reset}`);
  console.log('═'.repeat(70));
  console.log(`   Started at: ${new Date().toISOString()}`);
  console.log('   Note: Each suite runs in isolated process (singleton pattern)');
  console.log('═'.repeat(70));

  const results: AggregatedResults = {
    passed: 0,
    failed: 0,
    suites: [],
    startTime: Date.now()
  };

  let suitesToRun: Array<[string, string]> = Object.entries(testModules);
  if (specificSuite && testModules[specificSuite]) {
    suitesToRun = [[specificSuite, testModules[specificSuite]]];
    console.log(`\n   Running only: ${specificSuite} tests\n`);
  } else if (specificSuite) {
    console.log(`${colors.yellow}   Unknown suite: ${specificSuite}${colors.reset}`);
    console.log(`   Available suites: ${Object.keys(testModules).join(', ')}`);
    process.exit(1);
  }

  for (const [name, modulePath] of suitesToRun) {
    console.log(`\n${colors.bright}Running ${name} tests...${colors.reset}\n`);

    const result = await runTestModule(name, modulePath);
    results.suites.push(result);

    if (result.exitCode === 0) {
      results.passed++;
    } else {
      results.failed++;
    }
  }

  const totalDuration = Date.now() - results.startTime;
  printFinalSummary(results, totalDuration);

  process.exit(results.failed > 0 ? 1 : 0);
}

runAllTests().catch((error: unknown) => {
  console.error('Fatal error running test suite:', error);
  process.exit(1);
});
