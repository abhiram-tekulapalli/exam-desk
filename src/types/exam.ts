export type UserRole = 'admin' | 'student';

export type QuestionType = 'single_choice' | 'multiple_select' | 'true_false';
export type DifficultyLevel = 'Easy' | 'Medium' | 'Hard';
export type TestStatus = 'draft' | 'scheduled' | 'published' | 'active' | 'completed' | 'archived';
export type StudentStatus = 'active' | 'inactive' | 'superseded';
export type AttemptStatus = 'in_progress' | 'submitted' | 'auto_submitted' | 'evaluated';
export type SubmissionReason =
  | ''
  | 'MANUAL'
  | 'TIME_EXPIRED'
  | 'EXCESSIVE_FULLSCREEN_OR_TAB_VIOLATIONS';

export interface QuestionOption {
  key: string; // 'A' | 'B' | 'C' | 'D'
  text: string;
}

export interface QuestionBankItem {
  id: string;
  questionText: string;
  questionType: QuestionType;
  options: QuestionOption[];
  marks: number;
  negativeMarks: number;
  difficulty: DifficultyLevel;
  topic: string;
  category: string;
  imageUrl: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface QuestionKey {
  questionId: string;
  correctOptions: string[];
  explanation: string;
  updatedAt?: unknown;
}

export interface QuestionWithKey extends QuestionBankItem {
  correctOptions: string[];
  explanation: string;
}

export interface StudentAccount {
  uid: string;
  profileId: string;
  username: string;
  displayName: string;
  contactEmail?: string;
  phone?: string;
  group?: string;
  status: StudentStatus;
  mustChangePassword: boolean;
  totalAttempts: number;
  averageScore: number;
  bestScore: number;
  lastLoginAt?: unknown;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface QuestionSettings {
  randomizeQuestions: boolean;
  randomizeOptions: boolean;
  allowNavigation: boolean;
  allowMarkForReview: boolean;
  allowAnswerChanges: boolean;
  showQuestionPalette: boolean;
  allowUnanswered: boolean;
}

export interface MarkingSettings {
  passingPercentage: number;
  multipleSelectScoring: 'all_or_nothing' | 'partial';
  floorAtZero: boolean;
}

export interface ResultSettings {
  displayResultsImmediately: boolean;
  releaseAt: string;
  showCorrectAnswers: boolean;
  showExplanations: boolean;
  showLeaderboard: boolean;
  leaderboardAfterAllSubmitted: boolean;
}

export interface SecuritySettings {
  fullscreenRequired: boolean;
  tabSwitchMonitoring: boolean;
  maxViolations: number;
  autoSubmitOnViolationLimit: boolean;
  singleActiveAttempt: boolean;
  requireAccessCode: boolean;
}

export interface ExamTest {
  id: string;
  title: string;
  description: string;
  category: string;
  instructions: string;
  durationMinutes: number;
  maxMarks: number;
  passingPercentage: number;
  startTimeIso: string;
  endTimeIso: string;
  maxAttempts: number;
  status: TestStatus;
  assignmentMode: 'all' | 'group' | 'students';
  assignedGroup: string;
  assignedStudentProfileIds: string[];
  questionIds: string[];
  questionCount: number;
  requireAccessCode: boolean;
  accessCodeHash: string;
  questionSettings: QuestionSettings;
  markingSettings: MarkingSettings;
  resultSettings: ResultSettings;
  securitySettings: SecuritySettings;
  sealedKeysToken?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ExamTestQuestion {
  questionId: string;
  orderIndex: number;
  questionText: string;
  questionType: QuestionType;
  options: QuestionOption[];
  marks: number;
  negativeMarks: number;
  difficulty: DifficultyLevel;
  topic: string;
  imageUrl: string;
}

export interface ExamTestPrivateConfig {
  testId: string;
  accessCode: string;
  keys: Record<
    string,
    {
      questionType: QuestionType;
      marks: number;
      negativeMarks: number;
      correctOptions: string[];
      explanation: string;
    }
  >;
  updatedAt?: unknown;
}

export interface ViolationEvent {
  timestamp: string;
  type: 'FULLSCREEN_EXIT' | 'TAB_HIDDEN' | 'WINDOW_BLUR' | 'FULLSCREEN_UNSUPPORTED';
  message: string;
}

export interface ExamAttempt {
  id: string;
  testId: string;
  testTitle: string;
  studentUid: string;
  studentProfileId: string;
  studentUsername: string;
  studentName: string;
  studentGroup: string;
  status: AttemptStatus;
  questionOrder: string[];
  optionOrderMap: Record<string, string[]>;
  answers: Record<string, string[]>;
  markedForReview: string[];
  visitedQuestions: string[];
  violations: ViolationEvent[];
  violationCount: number;
  submissionReason: SubmissionReason;
  startedAtMs?: number;
  expiresAtMs: number;
  timerSignature: string;
  sealedResultToken?: string;
  startedAt?: unknown;
  submittedAt?: unknown;
  updatedAt?: unknown;
}

export interface QuestionBreakdownItem {
  questionId: string;
  questionText: string;
  questionType: QuestionType;
  selectedOptions: string[];
  correctOptions?: string[];
  isCorrect: boolean;
  isUnanswered: boolean;
  marksAwarded: number;
  maxMarks: number;
  explanation?: string;
}

export interface ExamResult {
  attemptId: string;
  testId: string;
  testTitle: string;
  testCategory: string;
  studentUid: string;
  studentProfileId: string;
  studentUsername: string;
  studentName: string;
  studentGroup: string;
  totalMarks: number;
  obtainedMarks: number;
  percentage: number;
  passed: boolean;
  correctCount: number;
  incorrectCount: number;
  unansweredCount: number;
  accuracy: number;
  timeTakenSeconds: number;
  submissionReason: string;
  violationCount: number;
  questionBreakdown: QuestionBreakdownItem[];
  released: boolean;
  releaseAtIso: string;
  showLeaderboard: boolean;
  leaderboardPublished: boolean;
  showCorrectAnswers: boolean;
  showExplanations: boolean;
  evaluatedAt?: unknown;
  createdAt?: unknown;
}

export interface AuditLog {
  id: string;
  actorUid: string;
  actorLabel: string;
  actorRole: 'admin' | 'student' | 'system';
  action: string;
  targetType: string;
  targetId: string;
  details: string;
  createdAt?: unknown;
}

export interface PlatformSettings {
  institutionName: string;
  supportContact: string;
  defaultDurationMinutes: number;
  defaultMaxViolations: number;
  allowStudentLeaderboard: boolean;
  updatedAt?: unknown;
}
