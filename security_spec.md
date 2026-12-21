# ExamDesk Security Specification

## 1. Data Invariants
1. Students can never read `/questionKeys`, `/tests/{testId}/private`, or `/questionBank` directly.
2. Students can never create, modify, or delete `/results/{attemptId}` documents; only verified administrators can write official evaluated results.
3. Students can never escalate their role, activate/deactivate themselves, or alter `totalAttempts`, `averageScore`, or `bestScore` in `/students/{uid}`.
4. Once an `/attempts/{attemptId}` document reaches a terminal status (`submitted`, `auto_submitted`, `evaluated`), students cannot modify any answers, violations, or timestamps.
5. All `createdAt` and `updatedAt` timestamps are strictly validated against `request.time`.
6. `/usernameDirectory/{username}` stores zero PII and permits single-document `get` only (no `list` scraping).

## 2. Dirty Dozen Attack Payloads (Expected: PERMISSION_DENIED)
1. **Admin Spoof on `/admins/{uid}`**: Non-admin user attempts `setDoc(/admins/attacker, { role: 'admin', ... })`.
2. **Self-Registration on `/students/{uid}`**: Unapproved user attempts `setDoc(/students/attacker, { status: 'active', ... })`.
3. **Score Tampering on `/students/{uid}`**: Active student updates `/students/{uid}` including `bestScore: 100`.
4. **Username Directory Scrape**: Unauthenticated or student user executes `getDocs(collection(db, 'usernameDirectory'))`.
5. **Answer Key Leak**: Active student executes `getDoc(doc(db, 'questionKeys', 'q1'))`.
6. **Test Private Config Leak**: Active student executes `getDoc(doc(db, 'tests/t1/private/answerKeys'))`.
7. **Post-Submit Answer Edit**: Student updates `/attempts/{attemptId}` after `status` is `'submitted'`.
8. **Client Timestamp Forgery**: Student creates `/attempts/{attemptId}` with backdated `startedAt` (`!= request.time`).
9. **Attempt Hijacking**: Student A reads or updates Student B's `/attempts/{attemptId}`.
10. **Result Forgery**: Student creates or updates `/results/{attemptId}` with `obtainedMarks: 100`.
11. **Shadow Field Injection**: Student updates `/students/{uid}` with extra field `isAdmin: true`.
12. **Audit Log Tampering**: User attempts to update or delete an existing `/auditLogs/{logId}` document.
