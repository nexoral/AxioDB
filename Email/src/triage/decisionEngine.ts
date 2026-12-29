import { MODELS } from '../config/constants.ts';

export interface ClefDecision {
  action: string;
  urgency: string;
  modelRoute: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object';
}

export function extractChoice(obj: unknown, fallback: string | null = null): string | null {
  if (!obj) return fallback;
  if (typeof obj === 'string') return obj;
  if (!isRecord(obj)) return fallback;
  if (obj.choice) return String(obj.choice);
  if (obj.selected) return String(obj.selected);
  if (obj.value) return String(obj.value);
  if (isRecord(obj.probabilities)) {
    const sorted = Object.entries(obj.probabilities)
      .filter((entry): entry is [string, number] => typeof entry[1] === 'number')
      .sort((a, b) => b[1] - a[1]);
    if (sorted.length > 0) return sorted[0][0];
  }
  return fallback;
}

export function parseClefDecision(response: unknown): ClefDecision | null {
  if (!isRecord(response)) return null;
  const result = isRecord(response.result) ? response.result : null;
  const answers = (result && isRecord(result.answers) ? result.answers : null)
    || (isRecord(response.answers) ? response.answers : null)
    || response;

  if (!isRecord(answers)) return null;

  const action = extractChoice(answers.action);
  const urgency = extractChoice(answers.urgency, 'NORMAL');
  const modelRoute = extractChoice(answers.model_route, 'LOW');

  if (!action) return null;
  return {
    action: String(action).toUpperCase(),
    urgency: String(urgency).toUpperCase(),
    modelRoute: String(modelRoute).toUpperCase(),
  };
}

export async function triageEmail(env: Env, emailState: string): Promise<ClefDecision | null> {
  console.log(`[Step 1: Clef] Starting triage with ${MODELS.DECISION}...`);

  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const clefResponse = await env.AI.run(MODELS.DECISION, {
        model: 'clef-flash',
        state: emailState,
        questions: {
          action: {
            type: 'choice',
            instructions: 'What action should be taken for this email regarding the AxioDB database?',
            criteria: {
              REPLY: 'A genuine technical question, usage question, or support inquiry about AxioDB that can be answered from documentation.',
              FORWARD: 'Security vulnerability report, data loss risk, legal threat, private account issue, sales inquiry, partnership, non-AxioDB topic, or bug needing private repo.',
              DROP: 'Marketing, newsletters, promotional material, spam, automated system notifications, receipts, or phishing.',
            },
          },
          urgency: {
            type: 'choice',
            instructions: 'What is the urgency level of this email?',
            criteria: {
              CRITICAL: 'Security vulnerability, exploit, 1-day/0-day bug, remote code execution, data loss risk, or legal threat.',
              HIGH: 'Production outage, blocking bug, crash, or urgent customer issue.',
              NORMAL: 'Standard technical question, API usage, or documentation inquiry.',
              LOW: 'Minor technical question, cosmetic feedback, or non-blocking inquiry.',
              PROMOTIONAL: 'Marketing, cold sales pitch, newsletter, automated system notification, spam, or promotional material.',
            },
          },
          model_route: {
            type: 'choice',
            instructions: 'What level of technical model capability is needed to answer this AxioDB inquiry accurately?',
            criteria: {
              NO_ROUTE: 'Email is spam, promotional, automated, or requires human forwarding; no AI reply model is needed.',
              LOW: 'Trivial one-line syntax questions, package installation commands, or basic package version checks.',
              MEDIUM: 'MCP AI agent integration, Docker container deployment, remote TCP access (AxioDBCloud), query operators, indexing strategies, transactions, pagination, runtime compatibility, or troubleshooting errors.',
              HIGH: 'Complex multi-collection aggregation pipelines, concurrency race conditions, custom operator registration (OperatorRegistry), intricate query code debugging, TypeScript typing, or internal engine architecture.',
            },
          },
        },
      });

      const decision = parseClefDecision(clefResponse);
      if (decision && decision.action) {
        console.log(
          `[Step 1: Clef Success] Attempt ${attempt} -> Action: ${decision.action} | Urgency: ${decision.urgency} | Route: ${decision.modelRoute}`
        );
        return decision;
      }
      throw new Error(`Unparseable Clef response: ${(JSON.stringify(clefResponse) || '').slice(0, 300)}`);
    } catch (error) {
      const messageText = error instanceof Error ? error.message : error;
      console.warn(`[Step 1: Clef Retry] Attempt ${attempt}/2 failed:`, messageText);
      if (attempt < 2) {
        await new Promise<void>((resolve) => setTimeout(resolve, 1500));
      } else {
        throw error;
      }
    }
  }

  return null;
}
