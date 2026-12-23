import { GoogleGenAI } from '@google/genai';
import { computeDataRichnessScore } from '../src/lib/scoring.ts';
import type {
  DataRichnessAnalysis,
  ExtractedTable,
  KeyFigure,
  QuestionRecord,
} from '../src/types/parliament.ts';

const MODEL_NAME = 'gemini-helium';

let cachedClient: GoogleGenAI | null = null;

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured in server secrets');
  }
  if (!cachedClient) {
    cachedClient = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
  }
  return cachedClient;
}

const ANALYSIS_RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    questionSummary: {
      type: 'string',
      description: 'Concise 1-2 sentence summary of what the Member of Parliament asked.',
    },
    newsroomSummary: {
      type: 'string',
      description: 'Objective 2-4 sentence summary of the ministry answer, emphasizing concrete numbers, trends, or lack of data.',
    },
    suggestedHeadline: {
      type: 'string',
      description: 'Crisp, factual newsroom headline highlighting the strongest verified finding (max 14 words).',
    },
    storyAngles: {
      type: 'array',
      items: { type: 'string' },
      description: '2 to 4 specific data-journalism story angles or infographic ideas strictly grounded in this reply.',
    },
    keyFigures: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          label: { type: 'string' },
          value: { type: 'string' },
          unit: { type: 'string' },
          context: { type: 'string' },
        },
        required: ['label', 'value'],
      },
      description: 'Up to 8 most newsworthy exact figures quoted directly from the document.',
    },
    dataGapsAndCaveats: {
      type: 'array',
      items: { type: 'string' },
      description: 'Any missing state/year data, "information is being collected", pending status, or methodological caveats.',
    },
    extractedTables: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          title: { type: 'string' },
          unitNote: { type: 'string' },
          headers: { type: 'array', items: { type: 'string' } },
          rows: {
            type: 'array',
            items: {
              type: 'array',
              items: { type: 'string' },
            },
          },
        },
        required: ['title', 'headers', 'rows'],
      },
      description: 'All data tables and annexure tables in the answer. Preserve exact numbers, headings, and units verbatim (up to 6 tables, up to 45 rows per table; if longer, include first 45 rows and note in unitNote).',
    },
    numericStats: {
      type: 'object',
      properties: {
        rawNumericCount: { type: 'integer' },
        percentageCount: { type: 'integer' },
        currencyCount: { type: 'integer' },
        yearCount: { type: 'integer' },
        hasMultiYearOrRegionalBreakdown: { type: 'boolean' },
      },
      required: ['rawNumericCount', 'percentageCount', 'currencyCount', 'yearCount', 'hasMultiYearOrRegionalBreakdown'],
    },
  },
  required: [
    'questionSummary',
    'newsroomSummary',
    'suggestedHeadline',
    'storyAngles',
    'keyFigures',
    'dataGapsAndCaveats',
    'extractedTables',
    'numericStats',
  ],
};

function sanitizeTables(rawTables: unknown): ExtractedTable[] {
  if (!Array.isArray(rawTables)) return [];
  return rawTables
    .slice(0, 8)
    .map((t: Record<string, unknown>, idx: number): ExtractedTable | null => {
      const headers = Array.isArray(t?.headers)
        ? t.headers.map((h) => String(h ?? '').trim()).slice(0, 16)
        : [];
      const rows = Array.isArray(t?.rows)
        ? t.rows
            .slice(0, 60)
            .map((r) => (Array.isArray(r) ? r.map((c) => String(c ?? '').trim()).slice(0, 16) : []))
            .filter((r) => r.some((c) => c.length > 0))
        : [];
      if (headers.length === 0 && rows.length === 0) return null;
      const columnCount = Math.max(headers.length, ...rows.map((r) => r.length), 0);
      return {
        title: String(t?.title || `Annexure Table ${idx + 1}`).trim(),
        unitNote: t?.unitNote ? String(t.unitNote).trim() : undefined,
        headers,
        rows,
        rowCount: rows.length,
        columnCount,
      };
    })
    .filter((t): t is ExtractedTable => t !== null);
}

function sanitizeKeyFigures(raw: unknown): KeyFigure[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .slice(0, 8)
    .map((item: Record<string, unknown>): KeyFigure | null => {
      const label = String(item?.label ?? '').trim();
      const value = String(item?.value ?? '').trim();
      if (!label || !value) return null;
      return {
        label,
        value,
        unit: item?.unit ? String(item.unit).trim() : undefined,
        context: item?.context ? String(item.context).trim() : undefined,
      };
    })
    .filter((k): k is KeyFigure => k !== null);
}

function sanitizeStringArray(raw: unknown, maxItems = 6): string[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((x) => String(x ?? '').trim())
    .filter(Boolean)
    .slice(0, maxItems);
}

export async function analyzeParliamentDocument(
  record: QuestionRecord,
  pdfBuffer: Buffer | null,
): Promise<DataRichnessAnalysis> {
  const ai = getGeminiClient();

  const systemInstruction = [
    'You are a senior Indian parliamentary data journalist and research editor.',
    'Analyze the official Lok Sabha or Rajya Sabha Question & Answer document with strict factual fidelity.',
    'Never invent, extrapolate, or guess numbers that do not appear in the document.',
    'Extract EVERY structured table and annexure table verbatim so a reporter can download it directly as CSV.',
    'Count quantitative figures, percentages, monetary values (Rs., ₹, crore, lakh, USD), and distinct years faithfully.',
    'Flag any data gaps, evasions, pending collections ("information is being collected"), or missing years clearly.',
    'Keep prose crisp, neutral, and immediately useful for newsroom story pitching.',
  ].join(' ');

  const metadataText = [
    `House: ${record.house === 'LS' ? 'Lok Sabha' : 'Rajya Sabha'}`,
    `Session: ${record.sessionLabel}`,
    `Question Number: ${record.questionNumber} (${record.questionType})`,
    `Sitting Date: ${record.sittingDate}`,
    `Ministry: ${record.ministry}`,
    `Subject: ${record.subject}`,
    record.askedBy.length ? `Asked by: ${record.askedBy.join(', ')}` : '',
    record.questionText ? `Question Text:\n${record.questionText}` : '',
    record.answerText ? `Answer Text:\n${record.answerText}` : '',
    'Return structured JSON strictly matching the schema.',
  ]
    .filter(Boolean)
    .join('\n');

  const inputBlocks = pdfBuffer
    ? [
        {
          type: 'document' as const,
          mime_type: 'application/pdf',
          data: pdfBuffer.toString('base64'),
        },
        {
          type: 'text' as const,
          text: metadataText,
        },
      ]
    : metadataText;

  let interaction;
  let lastError: unknown;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      interaction = await ai.interactions.create({
        model: MODEL_NAME,
        input: inputBlocks,
        system_instruction: systemInstruction,
        store: false,
        generation_config: {
          thinking_level: 'low',
        },
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: ANALYSIS_RESPONSE_SCHEMA,
        },
      });
      break;
    } catch (err) {
      lastError = err;
      const msg = err instanceof Error ? err.message : String(err);
      if (
        msg.includes('400') ||
        msg.includes('403') ||
        msg.includes('429') ||
        msg.includes('RESOURCE_EXHAUSTED') ||
        msg.includes('Rate limit') ||
        msg.includes('API_KEY_INVALID')
      ) {
        throw err;
      }
      if (attempt === 0) {
        await new Promise((r) => setTimeout(r, 900));
      }
    }
  }

  if (!interaction) {
    throw lastError instanceof Error ? lastError : new Error('Gemini analysis failed');
  }

  const rawJson = interaction.output_text?.trim();
  if (!rawJson) {
    throw new Error('Model returned an empty analysis response');
  }

  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    // Strip markdown fences if ever emitted
    const cleaned = rawJson.replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
    parsed = JSON.parse(cleaned);
  }

  const extractedTables = sanitizeTables(parsed.extractedTables);
  const keyFigures = sanitizeKeyFigures(parsed.keyFigures);
  const questionSummary = String(parsed.questionSummary || record.subject).trim();
  const newsroomSummary = String(parsed.newsroomSummary || 'No summary extracted from document.').trim();
  const suggestedHeadline = String(parsed.suggestedHeadline || record.subject).trim();
  const storyAngles = sanitizeStringArray(parsed.storyAngles, 5);
  const dataGapsAndCaveats = sanitizeStringArray(parsed.dataGapsAndCaveats, 6);
  const stats = (parsed.numericStats || {}) as Record<string, unknown>;

  const computed = computeDataRichnessScore({
    tables: extractedTables,
    newsroomSummary,
    questionSummary,
    storyAngles,
    keyFigures,
    subjectHint: record.subject,
    sittingDateHint: record.sittingDate,
    dataGapsAndCaveats,
    rawTextHint: `${record.questionText || ''} ${record.answerText || ''}`,
    modelNumericCount: Number(stats.rawNumericCount) || 0,
    modelPercentageCount: Number(stats.percentageCount) || 0,
    modelCurrencyCount: Number(stats.currencyCount) || 0,
    modelYearCount: Number(stats.yearCount) || 0,
    hasMultiYearOrRegionalBreakdown: Boolean(stats.hasMultiYearOrRegionalBreakdown),
  });

  return {
    ...computed,
    analysisSource: 'gemini_ai',
    extractedTables,
    questionSummary,
    newsroomSummary,
    suggestedHeadline,
    storyAngles,
    keyFigures,
    dataGapsAndCaveats,
    pdfBytes: pdfBuffer ? pdfBuffer.byteLength : undefined,
    analyzedAt: new Date().toISOString(),
  };
}
