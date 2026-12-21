import * as XLSX from 'xlsx';
import type {
  DifficultyLevel,
  QuestionOption,
  QuestionType,
  QuestionWithKey,
} from '../types/exam';

export const TEMPLATE_COLUMNS = [
  'question_text',
  'question_type',
  'option_a',
  'option_b',
  'option_c',
  'option_d',
  'correct_options',
  'marks',
  'negative_marks',
  'explanation',
  'difficulty',
  'topic',
  'image_url',
] as const;

export interface ParsedImportRow {
  rowNumber: number;
  question_text: string;
  question_type: string;
  option_a: string;
  option_b: string;
  option_c: string;
  option_d: string;
  correct_options: string;
  marks: string;
  negative_marks: string;
  explanation: string;
  difficulty: string;
  topic: string;
  image_url: string;
  errors: string[];
  isDuplicate: boolean;
  isValid: boolean;
}

export function downloadQuestionTemplate(): void {
  const rows = [
    [...TEMPLATE_COLUMNS],
    [
      'What is 12 × 12?',
      'single_choice',
      '124',
      '144',
      '134',
      '154',
      'B',
      2,
      0.5,
      '12 multiplied by 12 equals 144.',
      'Easy',
      'Multiplication',
      '',
    ],
    [
      'Which of the following are prime numbers?',
      'multiple_select',
      '2',
      '4',
      '7',
      '9',
      'A|C',
      4,
      1,
      '2 and 7 are divisible only by 1 and themselves.',
      'Medium',
      'Number Theory',
      '',
    ],
    [
      'The speed of light in vacuum is approximately 3 × 10^8 m/s.',
      'true_false',
      'True',
      'False',
      '',
      '',
      'A',
      1,
      0,
      'Standard physical constant in vacuum.',
      'Easy',
      'Physics',
      '',
    ],
  ];

  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet(rows);
  XLSX.utils.book_append_sheet(wb, ws, 'QuestionsTemplate');
  XLSX.writeFile(wb, 'examdesk_question_template.xlsx');
}

export function downloadCorrectedImportWorkbook(rows: ParsedImportRow[]): void {
  const header = [...TEMPLATE_COLUMNS, 'validation_errors'];
  const data = rows.map((r) => [
    r.question_text,
    r.question_type,
    r.option_a,
    r.option_b,
    r.option_c,
    r.option_d,
    r.correct_options,
    r.marks,
    r.negative_marks,
    r.explanation,
    r.difficulty,
    r.topic,
    r.image_url,
    r.errors.join(' | '),
  ]);
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet([header, ...data]);
  XLSX.utils.book_append_sheet(wb, ws, 'ImportReview');
  XLSX.writeFile(wb, 'examdesk_import_review.xlsx');
}

export function validateImportRows(
  rawRows: Omit<ParsedImportRow, 'errors' | 'isDuplicate' | 'isValid'>[],
  existingQuestionTexts: Set<string>
): ParsedImportRow[] {
  const seenInFile = new Set<string>();

  return rawRows.map((row) => {
    const errors: string[] = [];
    const text = row.question_text.trim();
    const normText = text.toLowerCase().replace(/\s+/g, ' ');
    const qType = row.question_type.trim().toLowerCase();

    if (!text) {
      errors.push('Missing question_text');
    } else if (text.length > 4000) {
      errors.push('question_text must not exceed 4000 characters');
    }

    let isDuplicate = false;
    if (normText) {
      if (seenInFile.has(normText) || existingQuestionTexts.has(normText)) {
        isDuplicate = true;
        errors.push('Duplicate question text detected');
      }
      seenInFile.add(normText);
    }

    if (!['single_choice', 'multiple_select', 'true_false'].includes(qType)) {
      errors.push('Invalid question_type (use single_choice, multiple_select, or true_false)');
    }

    const optA = row.option_a.trim();
    const optB = row.option_b.trim();
    const optC = row.option_c.trim();
    const optD = row.option_d.trim();

    if (qType === 'true_false') {
      // Accepts True/False in A/B or blank (auto-fills True/False)
      const normA = (optA || 'True').toLowerCase();
      const normB = (optB || 'False').toLowerCase();
      if (normA !== 'true' || normB !== 'false') {
        errors.push('true_false questions must use True in option_a and False in option_b');
      }
    } else {
      if (!optA || !optB) {
        errors.push('At least option_a and option_b are required');
      }
    }

    const rawCorrect = row.correct_options.trim().toUpperCase();
    const tokens = rawCorrect
      .split('|')
      .map((t) => t.trim())
      .filter(Boolean);

    if (tokens.length === 0) {
      errors.push('Missing correct_options');
    } else if (qType === 'single_choice') {
      if (tokens.length !== 1 || !['A', 'B', 'C', 'D'].includes(tokens[0])) {
        errors.push('single_choice requires one answer letter (A, B, C, or D)');
      } else {
        const optMap: Record<string, string> = { A: optA, B: optB, C: optC, D: optD };
        if (!optMap[tokens[0]]) {
          errors.push(`Answer key "${tokens[0]}" points to an empty option`);
        }
      }
    } else if (qType === 'multiple_select') {
      const invalid = tokens.filter((t) => !['A', 'B', 'C', 'D'].includes(t));
      if (invalid.length > 0) {
        errors.push(`Invalid correct_options letters: ${invalid.join(', ')}`);
      } else {
        const optMap: Record<string, string> = { A: optA, B: optB, C: optC, D: optD };
        for (const t of tokens) {
          if (!optMap[t]) {
            errors.push(`Answer key "${t}" points to an empty option`);
          }
        }
      }
    } else if (qType === 'true_false') {
      const first = tokens[0];
      const validTf =
        tokens.length === 1 && ['A', 'B', 'TRUE', 'FALSE'].includes(first);
      if (!validTf) {
        errors.push('true_false correct_options must be A, B, True, or False');
      }
    }

    const marksVal = Number(row.marks);
    if (!Number.isFinite(marksVal) || marksVal <= 0 || marksVal > 1000) {
      errors.push('marks must be between 0.01 and 1000');
    }

    const negVal = row.negative_marks.trim() === '' ? 0 : Number(row.negative_marks);
    if (!Number.isFinite(negVal) || negVal < 0 || negVal > 1000) {
      errors.push('negative_marks must be between 0 and 1000');
    }

    const diff = row.difficulty.trim().toLowerCase();
    if (diff && !['easy', 'medium', 'hard'].includes(diff)) {
      errors.push('difficulty must be Easy, Medium, or Hard');
    }

    if (row.explanation.trim().length > 4000) {
      errors.push('explanation must not exceed 4000 characters');
    }

    const trimmedImg = row.image_url.trim();
    if (trimmedImg && !/^https?:\/\//i.test(trimmedImg)) {
      errors.push('image_url must start with http:// or https://');
    } else if (trimmedImg.length > 1000) {
      errors.push('image_url must not exceed 1000 characters');
    }

    return {
      ...row,
      errors,
      isDuplicate,
      isValid: errors.length === 0,
    };
  });
}

export async function parseSpreadsheetFile(
  file: File,
  existingQuestionTexts: Set<string>
): Promise<{
  headerError: string | null;
  rows: ParsedImportRow[];
}> {
  const buffer = await file.arrayBuffer();
  const workbook = XLSX.read(buffer, { type: 'array' });
  const sheetName = workbook.SheetNames[0];
  if (!sheetName) {
    return { headerError: 'The uploaded file contains no readable sheets.', rows: [] };
  }

  const sheet = workbook.Sheets[sheetName];
  const matrix = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: '' });
  if (matrix.length < 2) {
    return { headerError: 'The file must include a header row and at least one question row.', rows: [] };
  }

  const rawHeaders = (matrix[0] || []).map((h) =>
    String(h).replace(/^\uFEFF/, '').trim().toLowerCase()
  );
  const missingCols = TEMPLATE_COLUMNS.filter((col, idx) => rawHeaders[idx] !== col);
  if (missingCols.length > 0) {
    return {
      headerError: `Column header mismatch. Expected exact order: ${TEMPLATE_COLUMNS.join(', ')}. Found: ${rawHeaders.slice(0, 13).join(', ')}`,
      rows: [],
    };
  }

  const rawRows: Omit<ParsedImportRow, 'errors' | 'isDuplicate' | 'isValid'>[] = [];
  for (let i = 1; i < matrix.length; i++) {
    const r = matrix[i] || [];
    const hasAnyValue = r.slice(0, 13).some((cell) => String(cell ?? '').trim() !== '');
    if (!hasAnyValue) continue;

    rawRows.push({
      rowNumber: i + 1,
      question_text: String(r[0] ?? ''),
      question_type: String(r[1] ?? ''),
      option_a: String(r[2] ?? ''),
      option_b: String(r[3] ?? ''),
      option_c: String(r[4] ?? ''),
      option_d: String(r[5] ?? ''),
      correct_options: String(r[6] ?? ''),
      marks: String(r[7] ?? ''),
      negative_marks: String(r[8] ?? '0'),
      explanation: String(r[9] ?? ''),
      difficulty: String(r[10] ?? 'Medium'),
      topic: String(r[11] ?? 'General'),
      image_url: String(r[12] ?? ''),
    });
  }

  return {
    headerError: null,
    rows: validateImportRows(rawRows, existingQuestionTexts),
  };
}

export function convertValidatedRowsToQuestions(
  rows: ParsedImportRow[]
): Omit<QuestionWithKey, 'createdAt' | 'updatedAt'>[] {
  return rows
    .filter((r) => r.isValid)
    .map((r, idx) => {
      const qType = r.question_type.trim().toLowerCase() as QuestionType;
      const options: QuestionOption[] = [];
      if (qType === 'true_false') {
        options.push({ key: 'A', text: 'True' }, { key: 'B', text: 'False' });
      } else {
        if (r.option_a.trim()) options.push({ key: 'A', text: r.option_a.trim() });
        if (r.option_b.trim()) options.push({ key: 'B', text: r.option_b.trim() });
        if (r.option_c.trim()) options.push({ key: 'C', text: r.option_c.trim() });
        if (r.option_d.trim()) options.push({ key: 'D', text: r.option_d.trim() });
      }

      let correctOptions = r.correct_options
        .trim()
        .toUpperCase()
        .split('|')
        .map((t) => t.trim())
        .filter(Boolean);

      if (qType === 'true_false') {
        if (correctOptions[0] === 'TRUE') correctOptions = ['A'];
        if (correctOptions[0] === 'FALSE') correctOptions = ['B'];
      }

      const rawDiff = r.difficulty.trim().toLowerCase();
      const difficulty: DifficultyLevel =
        rawDiff === 'easy' ? 'Easy' : rawDiff === 'hard' ? 'Hard' : 'Medium';

      return {
        id: `q_${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 7)}`,
        questionText: r.question_text.trim(),
        questionType: qType,
        options,
        marks: Number(r.marks),
        negativeMarks: r.negative_marks.trim() === '' ? 0 : Number(r.negative_marks),
        difficulty,
        topic: r.topic.trim() || 'General',
        category: r.topic.trim() || 'General',
        imageUrl: r.image_url.trim(),
        correctOptions: Array.from(new Set(correctOptions)),
        explanation: r.explanation.trim(),
      };
    });
}
