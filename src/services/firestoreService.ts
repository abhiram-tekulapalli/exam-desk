import { createUserWithEmailAndPassword, signOut } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { getDownloadURL, ref, uploadBytes } from 'firebase/storage';
import { apiRequest } from '../lib/api';
import {
  db,
  getProvisionerAuth,
  handleFirestoreError,
  OperationType,
  storage,
} from '../lib/firebase';
import {
  isResultReleased,
  makeSyntheticAuthEmail,
  normalizeUsername,
  sha256Hex,
  timestampToMs,
} from '../lib/utils';
import type {
  AuditLog,
  ExamAttempt,
  ExamResult,
  ExamTest,
  ExamTestPrivateConfig,
  ExamTestQuestion,
  PlatformSettings,
  QuestionBankItem,
  QuestionKey,
  QuestionWithKey,
  StudentAccount,
  TestStatus,
} from '../types/exam';

export async function writeAuditLog(params: {
  actorUid: string;
  actorLabel: string;
  actorRole: 'admin' | 'student' | 'system';
  action: string;
  targetType: string;
  targetId: string;
  details: string;
}): Promise<void> {
  const id = `log_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const path = `auditLogs/${id}`;
  try {
    await setDoc(doc(db, 'auditLogs', id), {
      id,
      actorUid: params.actorUid,
      actorLabel: params.actorLabel.slice(0, 200),
      actorRole: params.actorRole,
      action: params.action.slice(0, 80),
      targetType: params.targetType.slice(0, 60),
      targetId: params.targetId.slice(0, 128),
      details: params.details.slice(0, 1000),
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    console.warn('Audit log write warning:', path, err);
  }
}

export async function fetchAuditLogs(max = 120): Promise<AuditLog[]> {
  try {
    const snap = await getDocs(
      query(collection(db, 'auditLogs'), orderBy('createdAt', 'desc'), limit(max))
    );
    return snap.docs.map((d) => d.data() as AuditLog);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'auditLogs');
  }
}

// --- STUDENTS ---

export async function fetchStudents(max = 300): Promise<StudentAccount[]> {
  try {
    const snap = await getDocs(
      query(collection(db, 'students'), orderBy('createdAt', 'desc'), limit(max))
    );
    return snap.docs
      .map((d) => d.data() as StudentAccount)
      .filter((s) => s.status !== 'superseded');
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'students');
  }
}

export async function createStudentAccount(params: {
  displayName: string;
  username: string;
  contactEmail?: string;
  phone?: string;
  group?: string;
  tempPassword: string;
  adminUid: string;
  adminLabel: string;
}): Promise<{ student: StudentAccount; username: string; tempPassword: string }> {
  const cleanName = params.displayName.trim();
  if (!cleanName || cleanName.length > 120) {
    throw new Error('Student full name must be between 1 and 120 characters.');
  }
  const cleanUsername = normalizeUsername(params.username);
  if (cleanUsername.length < 2) {
    throw new Error('Username must be at least 2 alphanumeric characters.');
  }
  const cleanEmail = (params.contactEmail || '').trim();
  if (cleanEmail.length > 200) {
    throw new Error('Contact email must not exceed 200 characters.');
  }
  const cleanPhone = (params.phone || '').trim();
  if (cleanPhone.length > 40) {
    throw new Error('Phone number must not exceed 40 characters.');
  }
  const cleanGroup = (params.group || 'General').trim() || 'General';
  if (cleanGroup.length > 80) {
    throw new Error('Group name must not exceed 80 characters.');
  }

  const existingDir = await getDoc(doc(db, 'usernameDirectory', cleanUsername));
  if (existingDir.exists()) {
    throw new Error(`Username "${cleanUsername}" is already assigned.`);
  }

  const syntheticEmail = makeSyntheticAuthEmail();
  const provisioner = getProvisionerAuth();

  let newUid = '';
  try {
    const cred = await createUserWithEmailAndPassword(
      provisioner,
      syntheticEmail,
      params.tempPassword
    );
    newUid = cred.user.uid;
  } finally {
    await signOut(provisioner).catch(() => {});
  }

  const profileId = `prof_${newUid}`;
  const studentDoc: StudentAccount = {
    uid: newUid,
    profileId,
    username: cleanUsername,
    displayName: cleanName,
    contactEmail: cleanEmail,
    phone: cleanPhone,
    group: cleanGroup,
    status: 'active',
    mustChangePassword: true,
    totalAttempts: 0,
    averageScore: 0,
    bestScore: 0,
    lastLoginAt: null,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'students', newUid), studentDoc);
    batch.set(doc(db, 'usernameDirectory', cleanUsername), {
      username: cleanUsername,
      authEmail: syntheticEmail,
      studentUid: newUid,
      profileId,
      status: 'active',
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `students/${newUid}`);
  }

  await writeAuditLog({
    actorUid: params.adminUid,
    actorLabel: params.adminLabel,
    actorRole: 'admin',
    action: 'STUDENT_CREATED',
    targetType: 'student',
    targetId: newUid,
    details: `Created student account ${cleanUsername} (${cleanName}).`,
  });

  return { student: studentDoc, username: cleanUsername, tempPassword: params.tempPassword };
}

export async function updateStudentDetails(
  uid: string,
  updates: { displayName: string; contactEmail: string; phone: string; group: string },
  adminUid: string,
  adminLabel: string
): Promise<void> {
  const cleanName = updates.displayName.trim();
  if (!cleanName) {
    throw new Error('Student full name is required.');
  }
  try {
    await updateDoc(doc(db, 'students', uid), {
      displayName: cleanName.slice(0, 120),
      contactEmail: updates.contactEmail.trim().slice(0, 200),
      phone: updates.phone.trim().slice(0, 40),
      group: updates.group.trim().slice(0, 80),
      updatedAt: serverTimestamp(),
    });
    await writeAuditLog({
      actorUid: adminUid,
      actorLabel: adminLabel,
      actorRole: 'admin',
      action: 'STUDENT_UPDATED',
      targetType: 'student',
      targetId: uid,
      details: `Updated student profile for ${cleanName}.`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `students/${uid}`);
  }
}

export async function toggleStudentStatus(
  student: StudentAccount,
  nextStatus: 'active' | 'inactive',
  adminUid: string,
  adminLabel: string
): Promise<void> {
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'students', student.uid), {
      status: nextStatus,
      updatedAt: serverTimestamp(),
    });
    batch.update(doc(db, 'usernameDirectory', student.username), {
      status: nextStatus,
      updatedAt: serverTimestamp(),
    });
    await batch.commit();

    await writeAuditLog({
      actorUid: adminUid,
      actorLabel: adminLabel,
      actorRole: 'admin',
      action: nextStatus === 'active' ? 'STUDENT_ACTIVATED' : 'STUDENT_DEACTIVATED',
      targetType: 'student',
      targetId: student.uid,
      details: `${nextStatus === 'active' ? 'Activated' : 'Deactivated'} student ${student.username}.`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `students/${student.uid}`);
  }
}

export async function resetStudentCredentials(params: {
  student: StudentAccount;
  newTempPassword: string;
  adminUid: string;
  adminLabel: string;
}): Promise<{ username: string; tempPassword: string; newUid: string }> {
  const { student, newTempPassword, adminUid, adminLabel } = params;
  const syntheticEmail = makeSyntheticAuthEmail();
  const provisioner = getProvisionerAuth();

  let newUid = '';
  try {
    const cred = await createUserWithEmailAndPassword(provisioner, syntheticEmail, newTempPassword);
    newUid = cred.user.uid;
  } finally {
    await signOut(provisioner).catch(() => {});
  }

  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'students', student.uid), {
      status: 'superseded',
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'students', newUid), {
      uid: newUid,
      profileId: student.profileId,
      username: student.username,
      displayName: student.displayName,
      contactEmail: student.contactEmail || '',
      phone: student.phone || '',
      group: student.group || 'General',
      status: 'active',
      mustChangePassword: true,
      totalAttempts: student.totalAttempts || 0,
      averageScore: student.averageScore || 0,
      bestScore: student.bestScore || 0,
      lastLoginAt: null,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'usernameDirectory', student.username), {
      username: student.username,
      authEmail: syntheticEmail,
      studentUid: newUid,
      profileId: student.profileId,
      status: 'active',
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `students/${newUid}`);
  }

  await writeAuditLog({
    actorUid: adminUid,
    actorLabel: adminLabel,
    actorRole: 'admin',
    action: 'STUDENT_PASSWORD_RESET',
    targetType: 'student',
    targetId: newUid,
    details: `Reset credentials for ${student.username}. Previous credential session invalidated.`,
  });

  return { username: student.username, tempPassword: newTempPassword, newUid };
}

export async function deleteStudentAccount(
  student: StudentAccount,
  adminUid: string,
  adminLabel: string
): Promise<void> {
  try {
    const batch = writeBatch(db);
    batch.delete(doc(db, 'students', student.uid));
    batch.delete(doc(db, 'usernameDirectory', student.username));
    await batch.commit();

    await writeAuditLog({
      actorUid: adminUid,
      actorLabel: adminLabel,
      actorRole: 'admin',
      action: 'STUDENT_DELETED',
      targetType: 'student',
      targetId: student.uid,
      details: `Permanently deleted student record ${student.username} (${student.displayName}).`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `students/${student.uid}`);
  }
}

// --- QUESTION BANK ---

export async function fetchQuestionsWithKeys(max = 600): Promise<QuestionWithKey[]> {
  try {
    const [qSnap, kSnap] = await Promise.all([
      getDocs(query(collection(db, 'questionBank'), orderBy('createdAt', 'desc'), limit(max))),
      getDocs(query(collection(db, 'questionKeys'), limit(max))),
    ]);
    const keyMap = new Map<string, QuestionKey>();
    kSnap.forEach((d) => {
      const k = d.data() as QuestionKey;
      keyMap.set(k.questionId, k);
    });

    return qSnap.docs.map((d) => {
      const item = d.data() as QuestionBankItem;
      const key = keyMap.get(item.id);
      return {
        ...item,
        correctOptions: key?.correctOptions || ['A'],
        explanation: key?.explanation || '',
      };
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'questionBank');
  }
}

export async function saveQuestion(
  question: Omit<QuestionWithKey, 'createdAt' | 'updatedAt'>,
  isNew: boolean,
  adminUid: string,
  adminLabel: string
): Promise<void> {
  try {
    const batch = writeBatch(db);
    const qRef = doc(db, 'questionBank', question.id);
    const kRef = doc(db, 'questionKeys', question.id);

    const basePayload = {
      id: question.id,
      questionText: question.questionText.trim().slice(0, 4000),
      questionType: question.questionType,
      options: question.options,
      marks: Number(question.marks),
      negativeMarks: Number(question.negativeMarks),
      difficulty: question.difficulty,
      topic: question.topic.trim().slice(0, 120),
      category: question.category.trim().slice(0, 120),
      imageUrl: question.imageUrl.trim().slice(0, 1000),
      updatedAt: serverTimestamp(),
    };

    if (isNew) {
      batch.set(qRef, { ...basePayload, createdAt: serverTimestamp() });
    } else {
      batch.update(qRef, basePayload);
    }

    batch.set(kRef, {
      questionId: question.id,
      correctOptions: question.correctOptions,
      explanation: question.explanation.trim().slice(0, 4000),
      updatedAt: serverTimestamp(),
    });

    await batch.commit();

    await writeAuditLog({
      actorUid: adminUid,
      actorLabel: adminLabel,
      actorRole: 'admin',
      action: isNew ? 'QUESTION_CREATED' : 'QUESTION_UPDATED',
      targetType: 'question',
      targetId: question.id,
      details: `${isNew ? 'Created' : 'Updated'} question in topic "${question.topic || 'General'}".`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `questionBank/${question.id}`);
  }
}

export async function bulkImportQuestions(
  questions: Omit<QuestionWithKey, 'createdAt' | 'updatedAt'>[],
  adminUid: string,
  adminLabel: string,
  onProgress?: (done: number, total: number) => void
): Promise<void> {
  const CHUNK_SIZE = 150;
  let completed = 0;

  for (let i = 0; i < questions.length; i += CHUNK_SIZE) {
    const chunk = questions.slice(i, i + CHUNK_SIZE);
    const batch = writeBatch(db);
    for (const q of chunk) {
      batch.set(doc(db, 'questionBank', q.id), {
        id: q.id,
        questionText: q.questionText.trim().slice(0, 4000),
        questionType: q.questionType,
        options: q.options,
        marks: Number(q.marks),
        negativeMarks: Number(q.negativeMarks),
        difficulty: q.difficulty,
        topic: q.topic.trim().slice(0, 120),
        category: q.category.trim().slice(0, 120),
        imageUrl: q.imageUrl.trim().slice(0, 1000),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      batch.set(doc(db, 'questionKeys', q.id), {
        questionId: q.id,
        correctOptions: q.correctOptions,
        explanation: q.explanation.trim().slice(0, 4000),
        updatedAt: serverTimestamp(),
      });
    }
    try {
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'questionBank');
    }
    completed += chunk.length;
    onProgress?.(completed, questions.length);
  }

  await writeAuditLog({
    actorUid: adminUid,
    actorLabel: adminLabel,
    actorRole: 'admin',
    action: 'QUESTIONS_BULK_IMPORTED',
    targetType: 'questionBank',
    targetId: `batch_${questions.length}`,
    details: `Bulk imported ${questions.length} validated questions.`,
  });
}

export async function deleteQuestion(
  questionId: string,
  adminUid: string,
  adminLabel: string
): Promise<void> {
  try {
    const batch = writeBatch(db);
    batch.delete(doc(db, 'questionBank', questionId));
    batch.delete(doc(db, 'questionKeys', questionId));
    await batch.commit();

    await writeAuditLog({
      actorUid: adminUid,
      actorLabel: adminLabel,
      actorRole: 'admin',
      action: 'QUESTION_DELETED',
      targetType: 'question',
      targetId: questionId,
      details: `Deleted question ${questionId}.`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `questionBank/${questionId}`);
  }
}

export async function uploadQuestionImage(file: File, questionId: string): Promise<string> {
  const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_');
  const storageRef = ref(storage, `question-images/${questionId}/${Date.now()}_${safeName}`);
  await uploadBytes(storageRef, file);
  return getDownloadURL(storageRef);
}

// --- TESTS & SEALED KEYS ---

async function requestSealedKeysToken(payload: {
  testId: string;
  title: string;
  category: string;
  durationMinutes: number;
  passingPercentage: number;
  markingSettings: ExamTest['markingSettings'];
  resultSettings: ExamTest['resultSettings'];
  keys: Record<
    string,
    {
      questionType: QuestionWithKey['questionType'];
      marks: number;
      negativeMarks: number;
      correctOptions: string[];
      explanation: string;
      questionText?: string;
    }
  >;
}): Promise<string> {
  try {
    const res = await apiRequest<{ sealedKeysToken: string }>('/api/admin/seal-keys', {
      method: 'POST',
      body: payload,
    });
    return typeof res.sealedKeysToken === 'string' && res.sealedKeysToken.length <= 500000
      ? res.sealedKeysToken
      : '';
  } catch {
    return '';
  }
}

async function buildEnrichedKeysForTest(testId: string): Promise<
  Record<
    string,
    {
      questionType: QuestionWithKey['questionType'];
      marks: number;
      negativeMarks: number;
      correctOptions: string[];
      explanation: string;
      questionText?: string;
    }
  >
> {
  const [privSnap, qSnap] = await Promise.all([
    getDoc(doc(db, 'tests', testId, 'private', 'answerKeys')).catch(() => null),
    getDocs(collection(db, 'tests', testId, 'questions')).catch(() => null),
  ]);
  const qTextMap = new Map<string, ExamTestQuestion>();
  qSnap?.forEach((d) => {
    const q = d.data() as ExamTestQuestion;
    qTextMap.set(q.questionId, q);
  });

  const enriched: Record<
    string,
    {
      questionType: QuestionWithKey['questionType'];
      marks: number;
      negativeMarks: number;
      correctOptions: string[];
      explanation: string;
      questionText?: string;
    }
  > = {};

  if (privSnap && privSnap.exists()) {
    const priv = privSnap.data() as ExamTestPrivateConfig;
    for (const [qId, kVal] of Object.entries(priv.keys || {})) {
      enriched[qId] = {
        ...kVal,
        questionText: qTextMap.get(qId)?.questionText || '',
      };
    }
  } else {
    for (const [qId, qItem] of qTextMap.entries()) {
      const kSnap = await getDoc(doc(db, 'questionKeys', qId)).catch(() => null);
      if (kSnap && kSnap.exists()) {
        const k = kSnap.data() as QuestionKey;
        enriched[qId] = {
          questionType: qItem.questionType,
          marks: Number(qItem.marks),
          negativeMarks: Number(qItem.negativeMarks),
          correctOptions: k.correctOptions || [],
          explanation: k.explanation || '',
          questionText: qItem.questionText || '',
        };
      }
    }
  }
  return enriched;
}

export async function sealUnsealedPublishedTests(): Promise<void> {
  try {
    const snap = await getDocs(
      query(
        collection(db, 'tests'),
        where('status', 'in', ['published', 'active', 'completed']),
        limit(100)
      )
    );
    for (const d of snap.docs) {
      const test = d.data() as ExamTest;
      if (test.sealedKeysToken) continue;
      const keys = await buildEnrichedKeysForTest(test.id);
      if (Object.keys(keys).length === 0) continue;
      const sealedKeysToken = await requestSealedKeysToken({
        testId: test.id,
        title: test.title,
        category: test.category,
        durationMinutes: test.durationMinutes,
        passingPercentage: test.passingPercentage,
        markingSettings: test.markingSettings,
        resultSettings: test.resultSettings,
        keys,
      });
      if (sealedKeysToken) {
        await updateDoc(d.ref, {
          sealedKeysToken,
          updatedAt: serverTimestamp(),
        }).catch(() => {});
      }
    }
  } catch (err) {
    console.warn('Seal unsealed tests skipped:', err);
  }
}

export async function fetchAllTests(max = 100): Promise<ExamTest[]> {
  try {
    const snap = await getDocs(
      query(collection(db, 'tests'), orderBy('createdAt', 'desc'), limit(max))
    );
    return snap.docs.map((d) => d.data() as ExamTest);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'tests');
  }
}

export async function fetchPublishedTestsForStudent(
  student: StudentAccount
): Promise<ExamTest[]> {
  try {
    const snap = await getDocs(
      query(
        collection(db, 'tests'),
        where('status', 'in', ['published', 'active', 'completed']),
        limit(100)
      )
    );
    return snap.docs
      .map((d) => d.data() as ExamTest)
      .filter((t) => {
        if (t.assignmentMode === 'all') return true;
        if (t.assignmentMode === 'group') {
          return (
            !t.assignedGroup ||
            t.assignedGroup.toLowerCase() === (student.group || '').toLowerCase()
          );
        }
        if (t.assignmentMode === 'students') {
          return t.assignedStudentProfileIds.includes(student.profileId);
        }
        return true;
      });
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'tests');
  }
}

export async function fetchTestQuestionsForStudent(testId: string): Promise<ExamTestQuestion[]> {
  try {
    const snap = await getDocs(
      query(collection(db, 'tests', testId, 'questions'), orderBy('orderIndex', 'asc'), limit(300))
    );
    return snap.docs.map((d) => d.data() as ExamTestQuestion);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, `tests/${testId}/questions`);
  }
}

export async function fetchTestPrivateConfig(
  testId: string
): Promise<ExamTestPrivateConfig | null> {
  try {
    const snap = await getDoc(doc(db, 'tests', testId, 'private', 'answerKeys'));
    return snap.exists() ? (snap.data() as ExamTestPrivateConfig) : null;
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `tests/${testId}/private/answerKeys`);
  }
}

export async function saveTest(params: {
  test: Omit<ExamTest, 'createdAt' | 'updatedAt' | 'accessCodeHash'>;
  selectedQuestions: QuestionWithKey[];
  accessCode: string;
  isNew: boolean;
  adminUid: string;
  adminLabel: string;
}): Promise<void> {
  const { test, selectedQuestions, accessCode, isNew, adminUid, adminLabel } = params;
  const cleanCode = accessCode.trim();
  const accessCodeHash =
    test.requireAccessCode && cleanCode
      ? await sha256Hex(`${test.id}:${cleanCode}`)
      : '';

  const keysBundle: ExamTestPrivateConfig['keys'] = {};
  const enrichedKeys: Record<
    string,
    {
      questionType: QuestionWithKey['questionType'];
      marks: number;
      negativeMarks: number;
      correctOptions: string[];
      explanation: string;
      questionText?: string;
    }
  > = {};

  for (const q of selectedQuestions) {
    keysBundle[q.id] = {
      questionType: q.questionType,
      marks: Number(q.marks),
      negativeMarks: Number(q.negativeMarks),
      correctOptions: q.correctOptions,
      explanation: q.explanation || '',
    };
    enrichedKeys[q.id] = {
      ...keysBundle[q.id],
      questionText: q.questionText,
    };
  }

  const sealedKeysToken = await requestSealedKeysToken({
    testId: test.id,
    title: test.title,
    category: test.category,
    durationMinutes: test.durationMinutes,
    passingPercentage: test.passingPercentage,
    markingSettings: test.markingSettings,
    resultSettings: test.resultSettings,
    keys: enrichedKeys,
  });

  const testPayload = {
    ...test,
    accessCodeHash,
    sealedKeysToken,
    questionIds: selectedQuestions.map((q) => q.id),
    questionCount: selectedQuestions.length,
    updatedAt: serverTimestamp(),
  };

  try {
    type BatchOp =
      | { kind: 'set'; ref: ReturnType<typeof doc>; data: Record<string, unknown> }
      | { kind: 'update'; ref: ReturnType<typeof doc>; data: Record<string, unknown> }
      | { kind: 'delete'; ref: ReturnType<typeof doc> };

    const ops: BatchOp[] = [];
    const testRef = doc(db, 'tests', test.id);
    if (isNew) {
      ops.push({ kind: 'set', ref: testRef, data: { ...testPayload, createdAt: serverTimestamp() } });
    } else {
      ops.push({ kind: 'update', ref: testRef, data: testPayload });
      const existingQs = await getDocs(collection(db, 'tests', test.id, 'questions'));
      const keepIds = new Set(selectedQuestions.map((q) => q.id));
      existingQs.forEach((d) => {
        if (!keepIds.has(d.id)) {
          ops.push({ kind: 'delete', ref: d.ref });
        }
      });
    }

    selectedQuestions.forEach((q, idx) => {
      const sanitizedQuestion: ExamTestQuestion = {
        questionId: q.id,
        orderIndex: idx,
        questionText: q.questionText,
        questionType: q.questionType,
        options: q.options,
        marks: Number(q.marks),
        negativeMarks: Number(q.negativeMarks),
        difficulty: q.difficulty,
        topic: q.topic,
        imageUrl: q.imageUrl || '',
      };
      ops.push({
        kind: 'set',
        ref: doc(db, 'tests', test.id, 'questions', q.id),
        data: sanitizedQuestion as unknown as Record<string, unknown>,
      });
    });

    ops.push({
      kind: 'set',
      ref: doc(db, 'tests', test.id, 'private', 'answerKeys'),
      data: {
        testId: test.id,
        accessCode: cleanCode,
        keys: keysBundle,
        updatedAt: serverTimestamp(),
      },
    });

    const CHUNK_OPS = 400;
    for (let i = 0; i < ops.length; i += CHUNK_OPS) {
      const batch = writeBatch(db);
      for (const op of ops.slice(i, i + CHUNK_OPS)) {
        if (op.kind === 'set') batch.set(op.ref, op.data);
        else if (op.kind === 'update') batch.update(op.ref, op.data);
        else batch.delete(op.ref);
      }
      await batch.commit();
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `tests/${test.id}`);
  }

  await writeAuditLog({
    actorUid: adminUid,
    actorLabel: adminLabel,
    actorRole: 'admin',
    action: isNew ? 'TEST_CREATED' : 'TEST_UPDATED',
    targetType: 'test',
    targetId: test.id,
    details: `${isNew ? 'Created' : 'Updated'} examination "${test.title}" (${test.status}, ${selectedQuestions.length} questions).`,
  });
}

export async function updateTestStatus(
  test: ExamTest,
  nextStatus: TestStatus,
  adminUid: string,
  adminLabel: string
): Promise<void> {
  try {
    let sealedKeysToken = test.sealedKeysToken || '';
    if (['published', 'active', 'completed'].includes(nextStatus) && !sealedKeysToken) {
      const keys = await buildEnrichedKeysForTest(test.id);
      if (Object.keys(keys).length > 0) {
        sealedKeysToken = await requestSealedKeysToken({
          testId: test.id,
          title: test.title,
          category: test.category,
          durationMinutes: test.durationMinutes,
          passingPercentage: test.passingPercentage,
          markingSettings: test.markingSettings,
          resultSettings: test.resultSettings,
          keys,
        });
      }
    }

    await updateDoc(doc(db, 'tests', test.id), {
      status: nextStatus,
      ...(sealedKeysToken ? { sealedKeysToken } : {}),
      updatedAt: serverTimestamp(),
    });

    await writeAuditLog({
      actorUid: adminUid,
      actorLabel: adminLabel,
      actorRole: 'admin',
      action: 'TEST_STATUS_CHANGED',
      targetType: 'test',
      targetId: test.id,
      details: `Changed status of "${test.title}" to ${nextStatus}.`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `tests/${test.id}`);
  }
}

export async function deleteTest(
  test: ExamTest,
  adminUid: string,
  adminLabel: string
): Promise<void> {
  // Best-effort evaluate any pending attempts for this test before deleting its configuration
  try {
    const testAttemptsSnap = await getDocs(
      query(collection(db, 'attempts'), where('testId', '==', test.id), limit(200))
    );
    for (const d of testAttemptsSnap.docs) {
      const att = d.data() as ExamAttempt;
      if (att.status === 'submitted' || att.status === 'auto_submitted') {
        await evaluateAttemptAsAdmin(att, adminUid, adminLabel).catch(() => {});
      }
    }
  } catch {
    // Non-blocking pre-delete cleanup
  }

  try {
    const qs = await getDocs(collection(db, 'tests', test.id, 'questions'));
    const deleteRefs = [
      ...qs.docs.map((d) => d.ref),
      doc(db, 'tests', test.id, 'private', 'answerKeys'),
      doc(db, 'tests', test.id),
    ];
    const CHUNK_OPS = 400;
    for (let i = 0; i < deleteRefs.length; i += CHUNK_OPS) {
      const batch = writeBatch(db);
      for (const refItem of deleteRefs.slice(i, i + CHUNK_OPS)) {
        batch.delete(refItem);
      }
      await batch.commit();
    }
    await writeAuditLog({
      actorUid: adminUid,
      actorLabel: adminLabel,
      actorRole: 'admin',
      action: 'TEST_DELETED',
      targetType: 'test',
      targetId: test.id,
      details: `Deleted examination "${test.title}".`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `tests/${test.id}`);
  }
}

// --- ATTEMPTS & RESULTS ---

export async function fetchAttemptsForStudent(
  studentUid: string,
  studentProfileId?: string
): Promise<ExamAttempt[]> {
  try {
    const q = studentProfileId
      ? query(
          collection(db, 'attempts'),
          where('studentProfileId', '==', studentProfileId),
          limit(100)
        )
      : query(collection(db, 'attempts'), where('studentUid', '==', studentUid), limit(100));
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as ExamAttempt);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'attempts');
  }
}

export async function fetchAllAttempts(max = 200): Promise<ExamAttempt[]> {
  try {
    const snap = await getDocs(
      query(collection(db, 'attempts'), orderBy('startedAt', 'desc'), limit(max))
    );
    return snap.docs.map((d) => d.data() as ExamAttempt);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'attempts');
  }
}

export async function fetchPendingAttempts(max = 200): Promise<ExamAttempt[]> {
  try {
    const snap = await getDocs(
      query(
        collection(db, 'attempts'),
        where('status', 'in', ['submitted', 'auto_submitted']),
        limit(max)
      )
    );
    return snap.docs.map((d) => d.data() as ExamAttempt);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'attempts');
  }
}

export async function fetchResultsForStudent(
  studentUid: string,
  studentProfileId?: string
): Promise<ExamResult[]> {
  try {
    const q = studentProfileId
      ? query(
          collection(db, 'results'),
          where('studentProfileId', '==', studentProfileId),
          limit(100)
        )
      : query(collection(db, 'results'), where('studentUid', '==', studentUid), limit(100));
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as ExamResult);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'results');
  }
}

export async function fetchAllResults(max = 300): Promise<ExamResult[]> {
  try {
    const snap = await getDocs(
      query(collection(db, 'results'), orderBy('createdAt', 'desc'), limit(max))
    );
    return snap.docs.map((d) => d.data() as ExamResult);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'results');
  }
}

export async function fetchLeaderboardForTest(testId: string): Promise<ExamResult[]> {
  try {
    const snap = await getDocs(
      query(
        collection(db, 'results'),
        where('leaderboardPublished', '==', true),
        limit(200)
      )
    );
    return snap.docs
      .map((d) => d.data() as ExamResult)
      .filter((r) => r.testId === testId)
      .sort((a, b) => b.obtainedMarks - a.obtainedMarks || a.timeTakenSeconds - b.timeTakenSeconds);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'results');
  }
}

async function recomputeStudentStats(profileId: string, fallbackUid: string): Promise<void> {
  try {
    const studentResultsSnap = await getDocs(
      profileId
        ? query(collection(db, 'results'), where('studentProfileId', '==', profileId), limit(100))
        : query(collection(db, 'results'), where('studentUid', '==', fallbackUid), limit(100))
    );
    const scores = studentResultsSnap.docs.map((d) => (d.data() as ExamResult).percentage);
    if (scores.length === 0) return;

    const avg = Number((scores.reduce((a, b) => a + b, 0) / scores.length).toFixed(2));
    const best = Number(Math.max(...scores).toFixed(2));

    if (profileId) {
      const studentDocsSnap = await getDocs(
        query(collection(db, 'students'), where('profileId', '==', profileId), limit(10))
      );
      const activeDocs = studentDocsSnap.docs.filter(
        (d) => (d.data() as StudentAccount).status !== 'superseded'
      );
      const targetDocs = activeDocs.length > 0 ? activeDocs : studentDocsSnap.docs;
      for (const sDoc of targetDocs) {
        await updateDoc(sDoc.ref, {
          totalAttempts: scores.length,
          averageScore: avg,
          bestScore: best,
          updatedAt: serverTimestamp(),
        }).catch(() => {});
      }
    } else if (fallbackUid) {
      await updateDoc(doc(db, 'students', fallbackUid), {
        totalAttempts: scores.length,
        averageScore: avg,
        bestScore: best,
        updatedAt: serverTimestamp(),
      }).catch(() => {});
    }
  } catch (err) {
    console.warn('Aggregate student stats update skipped:', err);
  }
}

async function commitEvaluatedResult(
  attempt: ExamAttempt,
  resultPayload: ExamResult,
  adminUid: string,
  adminLabel: string
): Promise<ExamResult> {
  const firestoreResult: ExamResult = {
    ...resultPayload,
    evaluatedAt: serverTimestamp(),
    createdAt: serverTimestamp(),
  };

  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'results', attempt.id), firestoreResult);
    batch.update(doc(db, 'attempts', attempt.id), {
      status: 'evaluated',
      updatedAt: serverTimestamp(),
    });
    await batch.commit();

    await recomputeStudentStats(attempt.studentProfileId || '', attempt.studentUid);

    await writeAuditLog({
      actorUid: adminUid,
      actorLabel: adminLabel,
      actorRole: 'admin',
      action: 'ATTEMPT_EVALUATED',
      targetType: 'attempt',
      targetId: attempt.id,
      details: `Evaluated ${attempt.studentUsername} on "${resultPayload.testTitle}" (${resultPayload.obtainedMarks}/${resultPayload.totalMarks}).`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `results/${attempt.id}`);
  }

  return firestoreResult;
}

export async function evaluateAttemptAsAdmin(
  attempt: ExamAttempt,
  adminUid: string,
  adminLabel: string
): Promise<ExamResult> {
  // 1. Check if a result document already exists and repair stale attempt status
  const existingResultSnap = await getDoc(doc(db, 'results', attempt.id)).catch(() => null);
  if (existingResultSnap && existingResultSnap.exists()) {
    const existingResult = existingResultSnap.data() as ExamResult;
    if (attempt.status !== 'evaluated') {
      await updateDoc(doc(db, 'attempts', attempt.id), {
        status: 'evaluated',
        updatedAt: serverTimestamp(),
      }).catch(() => {});
    }
    return existingResult;
  }

  // 2. If the attempt carries a server-sealed evaluation token, verify & commit directly
  if (attempt.sealedResultToken) {
    try {
      const verified = await apiRequest<{ result: ExamResult }>('/api/exam/verify-result', {
        method: 'POST',
        body: { attemptId: attempt.id, sealedResultToken: attempt.sealedResultToken },
      });
      if (verified?.result) {
        return await commitEvaluatedResult(attempt, verified.result, adminUid, adminLabel);
      }
    } catch {
      // Fall back to Firestore key reconstruction below
    }
  }

  // 3. Reconstruct evaluation configuration from test document + private keys + questionBank fallback
  const [testSnap, privSnap, qSnap] = await Promise.all([
    getDoc(doc(db, 'tests', attempt.testId)).catch(() => null),
    getDoc(doc(db, 'tests', attempt.testId, 'private', 'answerKeys')).catch(() => null),
    getDocs(collection(db, 'tests', attempt.testId, 'questions')).catch(() => null),
  ]);

  const test: Partial<ExamTest> =
    testSnap && testSnap.exists()
      ? (testSnap.data() as ExamTest)
      : {
          id: attempt.testId,
          title: attempt.testTitle || 'Examination',
          category: 'General',
          durationMinutes: 60,
          passingPercentage: 40,
          markingSettings: {
            passingPercentage: 40,
            multipleSelectScoring: 'all_or_nothing',
            floorAtZero: true,
          },
          resultSettings: {
            displayResultsImmediately: false,
            releaseAt: '',
            showCorrectAnswers: false,
            showExplanations: false,
            showLeaderboard: false,
            leaderboardAfterAllSubmitted: false,
          },
        };

  const qMap = new Map<string, ExamTestQuestion>();
  qSnap?.forEach((d) => {
    const q = d.data() as ExamTestQuestion;
    qMap.set(q.questionId, q);
  });

  const privKeys: ExamTestPrivateConfig['keys'] =
    privSnap && privSnap.exists() ? { ...((privSnap.data() as ExamTestPrivateConfig).keys || {}) } : {};

  const questionIds =
    attempt.questionOrder && attempt.questionOrder.length > 0
      ? attempt.questionOrder
      : Object.keys(privKeys);

  // Fallback recovery from questionKeys / questionBank when private/answerKeys or test is missing
  const missingKeyIds = questionIds.filter((qId) => !privKeys[qId]);
  if (missingKeyIds.length > 0) {
    await Promise.all(
      missingKeyIds.map(async (qId) => {
        const [kSnap, qbSnap] = await Promise.all([
          getDoc(doc(db, 'questionKeys', qId)).catch(() => null),
          qMap.has(qId) ? Promise.resolve(null) : getDoc(doc(db, 'questionBank', qId)).catch(() => null),
        ]);
        const tQ = qMap.get(qId);
        const qbQ = qbSnap && qbSnap.exists() ? (qbSnap.data() as QuestionBankItem) : null;
        const sourceQ = tQ || qbQ;
        if (kSnap && kSnap.exists() && sourceQ) {
          const k = kSnap.data() as QuestionKey;
          privKeys[qId] = {
            questionType: sourceQ.questionType,
            marks: Number(sourceQ.marks) || 1,
            negativeMarks: Number(sourceQ.negativeMarks) || 0,
            correctOptions: k.correctOptions || [],
            explanation: k.explanation || '',
          };
          if (!tQ && qbQ) {
            qMap.set(qId, {
              questionId: qbQ.id,
              orderIndex: 0,
              questionText: qbQ.questionText,
              questionType: qbQ.questionType,
              options: qbQ.options,
              marks: qbQ.marks,
              negativeMarks: qbQ.negativeMarks,
              difficulty: qbQ.difficulty,
              topic: qbQ.topic,
              imageUrl: qbQ.imageUrl,
            });
          }
        }
      })
    );
  }

  const recoverableIds = questionIds.filter((qId) => Boolean(privKeys[qId]));
  if (recoverableIds.length === 0) {
    throw new Error(
      'Unrecoverable attempt: the examination and all of its source questions were permanently deleted.'
    );
  }

  let totalMarks = 0;
  let obtainedMarks = 0;
  let correctCount = 0;
  let incorrectCount = 0;
  let unansweredCount = 0;
  const breakdown = [];

  for (const qId of recoverableIds) {
    const keyItem = privKeys[qId];
    const maxMarks = Number(keyItem.marks) || 0;
    const negMarks = Number(keyItem.negativeMarks) || 0;
    totalMarks += maxMarks;

    const rawSel = Array.isArray(attempt.answers?.[qId]) ? attempt.answers[qId] : [];
    const selected = Array.from(
      new Set(rawSel.map((s) => String(s).trim().toUpperCase()).filter(Boolean))
    ).sort();
    const correct = Array.from(
      new Set((keyItem.correctOptions || []).map((s) => String(s).trim().toUpperCase()).filter(Boolean))
    ).sort();

    const isUnanswered = selected.length === 0;
    let isCorrect = false;
    let marksAwarded = 0;

    if (isUnanswered) {
      unansweredCount += 1;
    } else if (keyItem.questionType === 'multiple_select') {
      const exact =
        correct.length > 0 &&
        selected.length === correct.length &&
        selected.every((v, idx) => v === correct[idx]);
      if (exact) {
        isCorrect = true;
        correctCount += 1;
        marksAwarded = maxMarks;
      } else if (test.markingSettings?.multipleSelectScoring === 'partial') {
        const hasWrong = selected.some((v) => !correct.includes(v));
        if (hasWrong) {
          incorrectCount += 1;
          marksAwarded = -negMarks;
        } else {
          const ratio = correct.length > 0 ? selected.length / correct.length : 0;
          marksAwarded = Number((maxMarks * ratio).toFixed(2));
          if (ratio === 1) {
            isCorrect = true;
            correctCount += 1;
          } else {
            incorrectCount += 1;
          }
        }
      } else {
        incorrectCount += 1;
        marksAwarded = -negMarks;
      }
    } else {
      const exact = selected.length === 1 && correct.length === 1 && selected[0] === correct[0];
      if (exact) {
        isCorrect = true;
        correctCount += 1;
        marksAwarded = maxMarks;
      } else {
        incorrectCount += 1;
        marksAwarded = -negMarks;
      }
    }

    obtainedMarks += marksAwarded;
    breakdown.push({
      questionId: qId,
      questionText: qMap.get(qId)?.questionText || '',
      questionType: keyItem.questionType,
      selectedOptions: selected,
      correctOptions: correct,
      isCorrect,
      isUnanswered,
      marksAwarded: Number(marksAwarded.toFixed(2)),
      maxMarks,
      explanation: keyItem.explanation || '',
    });
  }

  if (test.markingSettings?.floorAtZero && obtainedMarks < 0) obtainedMarks = 0;
  obtainedMarks = Number(obtainedMarks.toFixed(2));
  totalMarks = Number(totalMarks.toFixed(2));

  const pct =
    totalMarks > 0
      ? Number(Math.max(0, Math.min(100, (obtainedMarks / totalMarks) * 100)).toFixed(2))
      : 0;
  const attemptedCount = correctCount + incorrectCount;
  const accuracy =
    attemptedCount > 0 ? Number(((correctCount / attemptedCount) * 100).toFixed(2)) : 0;
  const passed = pct >= (test.markingSettings?.passingPercentage ?? test.passingPercentage ?? 40);

  const startedMs =
    typeof attempt.startedAtMs === 'number' && attempt.startedAtMs > 0
      ? attempt.startedAtMs
      : timestampToMs(attempt.startedAt) || Date.now();
  const submittedMs =
    timestampToMs(attempt.submittedAt) ||
    (attempt.expiresAtMs > startedMs ? Math.min(Date.now(), attempt.expiresAtMs) : Date.now());
  const rawSeconds = Math.max(0, Math.round((submittedMs - startedMs) / 1000));
  const maxDurationSeconds = Math.max(0, Math.round((Number(test.durationMinutes) || 0) * 60));
  const timeTakenSeconds =
    maxDurationSeconds > 0 ? Math.min(maxDurationSeconds, rawSeconds) : rawSeconds;

  const released = Boolean(test.resultSettings?.displayResultsImmediately);
  const releaseAtIso = test.resultSettings?.releaseAt || '';
  const releaseReady = isResultReleased(released, releaseAtIso);

  const resultPayload: ExamResult = {
    attemptId: attempt.id,
    testId: test.id || attempt.testId,
    testTitle: test.title || attempt.testTitle || 'Examination',
    testCategory: test.category || 'General',
    studentUid: attempt.studentUid,
    studentProfileId: attempt.studentProfileId,
    studentUsername: attempt.studentUsername,
    studentName: attempt.studentName,
    studentGroup: attempt.studentGroup,
    totalMarks,
    obtainedMarks,
    percentage: pct,
    passed,
    correctCount,
    incorrectCount,
    unansweredCount,
    accuracy,
    timeTakenSeconds,
    submissionReason: attempt.submissionReason || 'MANUAL',
    violationCount: attempt.violationCount || 0,
    questionBreakdown: breakdown,
    released,
    releaseAtIso,
    showLeaderboard: Boolean(test.resultSettings?.showLeaderboard),
    leaderboardPublished: releaseReady && Boolean(test.resultSettings?.showLeaderboard),
    showCorrectAnswers: Boolean(test.resultSettings?.showCorrectAnswers),
    showExplanations: Boolean(test.resultSettings?.showExplanations),
  };

  return commitEvaluatedResult(attempt, resultPayload, adminUid, adminLabel);
}

let pendingAutoEvalRun: Promise<{
  evaluatedCount: number;
  failed: { attempt: ExamAttempt; reason: string }[];
}> | null = null;

export async function autoEvaluatePendingAttempts(
  adminUid: string,
  adminLabel: string
): Promise<{ evaluatedCount: number; failed: { attempt: ExamAttempt; reason: string }[] }> {
  if (pendingAutoEvalRun) return pendingAutoEvalRun;

  pendingAutoEvalRun = (async () => {
    let evaluatedCount = 0;
    const failed: { attempt: ExamAttempt; reason: string }[] = [];
    const pending = await fetchPendingAttempts(200);
    for (const att of pending) {
      try {
        await evaluateAttemptAsAdmin(att, adminUid, adminLabel);
        evaluatedCount += 1;
      } catch (err) {
        failed.push({
          attempt: att,
          reason: err instanceof Error ? err.message : 'Unable to evaluate attempt.',
        });
      }
    }
    return { evaluatedCount, failed };
  })().finally(() => {
    pendingAutoEvalRun = null;
  });

  return pendingAutoEvalRun;
}

export async function deleteAttemptAsAdmin(
  attemptId: string,
  adminUid: string,
  adminLabel: string
): Promise<void> {
  try {
    await deleteDoc(doc(db, 'attempts', attemptId));
    await writeAuditLog({
      actorUid: adminUid,
      actorLabel: adminLabel,
      actorRole: 'admin',
      action: 'ORPHAN_ATTEMPT_DELETED',
      targetType: 'attempt',
      targetId: attemptId,
      details: `Removed unrecoverable pending attempt ${attemptId}.`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `attempts/${attemptId}`);
  }
}

export async function updateResultVisibility(
  attemptId: string,
  updates: {
    released?: boolean;
    releaseAtIso?: string;
    showLeaderboard?: boolean;
    leaderboardPublished?: boolean;
    showCorrectAnswers?: boolean;
    showExplanations?: boolean;
  },
  adminUid: string,
  adminLabel: string
): Promise<void> {
  try {
    await updateDoc(doc(db, 'results', attemptId), {
      ...updates,
      evaluatedAt: serverTimestamp(),
    });
    await writeAuditLog({
      actorUid: adminUid,
      actorLabel: adminLabel,
      actorRole: 'admin',
      action: 'RESULT_VISIBILITY_UPDATED',
      targetType: 'result',
      targetId: attemptId,
      details: `Updated release/visibility flags for result ${attemptId}.`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `results/${attemptId}`);
  }
}

// --- SETTINGS ---

export async function fetchPlatformSettings(): Promise<PlatformSettings> {
  try {
    const snap = await getDoc(doc(db, 'settings', 'platform'));
    if (snap.exists()) return snap.data() as PlatformSettings;
    return {
      institutionName: 'ExamDesk Institution',
      supportContact: '',
      defaultDurationMinutes: 60,
      defaultMaxViolations: 3,
      allowStudentLeaderboard: true,
    };
  } catch {
    return {
      institutionName: 'ExamDesk Institution',
      supportContact: '',
      defaultDurationMinutes: 60,
      defaultMaxViolations: 3,
      allowStudentLeaderboard: true,
    };
  }
}

export async function savePlatformSettings(
  settings: Omit<PlatformSettings, 'updatedAt'>,
  adminUid: string,
  adminLabel: string
): Promise<void> {
  try {
    await setDoc(doc(db, 'settings', 'platform'), {
      ...settings,
      updatedAt: serverTimestamp(),
    });
    await writeAuditLog({
      actorUid: adminUid,
      actorLabel: adminLabel,
      actorRole: 'admin',
      action: 'SETTINGS_UPDATED',
      targetType: 'settings',
      targetId: 'platform',
      details: `Updated platform settings (${settings.institutionName}).`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'settings/platform');
  }
}
