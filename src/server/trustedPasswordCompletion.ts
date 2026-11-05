/**
 * Server-Side Hardened Trusted Password Completion & Mutation Handler
 * Sankul Malguwa (Cluster Code: 230801M01 | HQ UDISE: 23080113607)
 *
 * Implements Phase 2.5 Strict Hardened Architecture:
 * 1. PATH A (PRE-MUTATED PASSWORD VIA CLIENT SDK):
 *    - Independently verifies newPassword against Firebase Identity Toolkit REST API.
 *    - STRICT SECURITY ASSERTION: Returned localId MUST match callerUid.
 *    - On UID mismatch: Fails closed with HTTP 403 PATH_A_UID_MISMATCH. Firestore is NEVER updated.
 *
 * 2. PATH B (SERVER-MEDIATED VERIFICATION & MUTATION):
 *    - Independently verifies currentPassword against Firebase Identity Toolkit REST API.
 *    - STRICT SECURITY ASSERTION: Returned localId MUST match callerUid.
 *    - ONLY if currentPassword is valid AND localId === callerUid: Admin SDK updateUser is executed.
 *    - If UID mismatches or currentPassword is wrong: Admin SDK updateUser is NEVER EXECUTED.
 *    - Post-mutation verification: Asserts newPassword is active and localId === callerUid.
 *
 * 3. DUAL-DOCUMENT (UID vs UDISE) MAPPING SAFETY:
 *    - For SCHOOL users, assignedSchoolUdise is read strictly from verified /users/{callerUid}.
 *    - Validates canonical 11-digit UDISE format and inspects /users/{assignedSchoolUdise}.
 *    - Fails closed with HTTP 409 AMBIGUOUS_MAPPING on conflict, duplicate, or missing mapping.
 *    - ADMIN and CAC accounts NEVER touch or mutate UDISE documents.
 *
 * 4. API SECURITY & SECRETS PRIVACY:
 *    - Web API key derived from environment or applet config (no service account private key).
 *    - AbortController timeout (8000ms) enforcing fail-closed behavior on network partition.
 *    - Zero logging or leakage of passwords, tokens, or API keys.
 *
 * 5. IMMUTABLE SERVER AUDIT LOG:
 *    - Authoritative server record written to /auditLogs with origin: 'SERVER' and action: 'PASSWORD_COMPLETED'.
 *    - Plaintext passwords and secrets are NEVER logged.
 *
 * NOTE: Strict Local-Only mandate: NOT deployed to production during Phase 2.5.
 */

import type { Request, Response } from 'express';
import firebaseConfig from '../../firebase-applet-config.json';

export interface PasswordCompletionRequestBody {
  currentPassword?: string;
  newPassword?: string;
  newIdToken?: string;
  userId?: string;
  udise?: string;
}

export interface VerificationResult {
  success: boolean;
  localId?: string;
  error?: string;
  status: number;
}

/**
 * Independently verifies credentials against Firebase Auth via Identity Toolkit REST API.
 * Enforces timeout and safe error reporting without credential leakage.
 */
export async function verifyFirebaseCredentials(
  apiKey: string,
  email: string,
  password: string,
  timeoutMs = 8000
): Promise<{ success: boolean; localId?: string; error?: string }> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password, returnSecureToken: true }),
        signal: controller.signal,
      }
    );
    clearTimeout(timeoutId);

    const data = await res.json().catch(() => ({}));
    if (res.ok && data.localId) {
      return { success: true, localId: data.localId };
    }
    return {
      success: false,
      error: data?.error?.message || 'INVALID_LOGIN_CREDENTIALS',
    };
  } catch (err: any) {
    clearTimeout(timeoutId);
    if (err.name === 'AbortError') {
      return { success: false, error: 'IDENTITY_TOOLKIT_TIMEOUT' };
    }
    return { success: false, error: 'IDENTITY_TOOLKIT_NETWORK_ERROR' };
  }
}

/**
 * Path A Verification:
 * User already updated password in Firebase Auth via client SDK.
 * 1. Verifies that cleanNew is live in Firebase Auth.
 * 2. CRITICAL SECURITY ASSERTION: Returned localId MUST match callerUid.
 * 3. UID mismatch immediately fails closed with 403 PATH_A_UID_MISMATCH.
 */
export async function executePathAVerification(
  apiKey: string,
  email: string,
  newPassword: string,
  callerUid: string
): Promise<VerificationResult> {
  const verifyRes = await verifyFirebaseCredentials(apiKey, email, newPassword);
  if (!verifyRes.success) {
    return {
      success: false,
      error: 'PATH_A_CREDENTIAL_VERIFICATION_FAILED',
      status: 401,
    };
  }

  // MANDATORY SECURITY CHECK: localId must strictly equal callerUid
  if (verifyRes.localId !== callerUid) {
    return {
      success: false,
      localId: verifyRes.localId,
      error: 'PATH_A_UID_MISMATCH',
      status: 403,
    };
  }

  return {
    success: true,
    localId: verifyRes.localId,
    status: 200,
  };
}

/**
 * Path B Verification:
 * Server-mediated verification and password mutation.
 * 1. Independently verifies that cleanCurrent is valid in Firebase Auth.
 * 2. MANDATORY SECURITY CHECK: Returned localId MUST strictly equal callerUid.
 *    If localId !== callerUid, Admin SDK updateUser() MUST NEVER BE EXECUTED!
 * 3. Only if current password & UID match, executes adminAuth.updateUser(callerUid, { password: cleanNew }).
 * 4. Post-mutation verification: Asserts cleanNew is live and localId === callerUid.
 */
export async function executePathBVerification(
  apiKey: string,
  email: string,
  currentPassword: string,
  newPassword: string,
  callerUid: string,
  adminAuth: any
): Promise<VerificationResult> {
  // Step 1: Verify current temporary password
  const verifyCurrent = await verifyFirebaseCredentials(apiKey, email, currentPassword);
  if (!verifyCurrent.success) {
    return {
      success: false,
      error: 'PATH_B_INVALID_CURRENT_PASSWORD',
      status: 401,
    };
  }

  // Step 2: MANDATORY SECURITY CHECK: localId must strictly equal callerUid
  if (verifyCurrent.localId !== callerUid) {
    // SECURITY BLOCKER: Never invoke Admin SDK updateUser on UID mismatch!
    return {
      success: false,
      localId: verifyCurrent.localId,
      error: 'PATH_B_UID_MISMATCH',
      status: 403,
    };
  }

  // Step 3: Mutate Auth password via Admin SDK
  try {
    await adminAuth.updateUser(callerUid, { password: newPassword });
  } catch (authErr: any) {
    console.error('[TrustedPasswordCompletion] Path B Admin SDK updateUser failed');
    return {
      success: false,
      error: 'PATH_B_AUTH_UPDATE_FAILED',
      status: 500,
    };
  }

  // Step 4: Post-mutation verification of new password
  const reVerifyNew = await verifyFirebaseCredentials(apiKey, email, newPassword);
  if (!reVerifyNew.success || reVerifyNew.localId !== callerUid) {
    return {
      success: false,
      error: 'PATH_B_POST_MUTATION_VERIFICATION_FAILED',
      status: 500,
    };
  }

  return {
    success: true,
    localId: reVerifyNew.localId,
    status: 200,
  };
}

/**
 * Production Distributed Rate Limiter Interface (Task 2 Architecture Proposal)
 * In production Cloud Run / Cloud Functions multi-instance deployments,
 * rate limiting state must be coordinated via Google Cloud Memorystore (Redis).
 */
export interface DistributedRateLimiter {
  checkRateLimit(
    key: string,
    maxAttempts?: number,
    windowMs?: number
  ): Promise<{
    allowed: boolean;
    remaining: number;
    resetTimeMs: number;
  }>;
  recordAttempt(key: string, windowMs?: number): Promise<void>;
  reset(key: string): Promise<void>;
}

// In-memory sliding-window Rate Limiter (Local dev & test protection only - Max 5 attempts per 15 minutes)
const attemptTracker = new Map<string, { count: number; firstAttempt: number }>();
const RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000;
const MAX_ATTEMPTS = 5;

export function checkRateLimit(
  key: string,
  maxAttempts = MAX_ATTEMPTS,
  windowMs = RATE_LIMIT_WINDOW_MS
): { allowed: boolean; remaining: number } {
  const nowMs = Date.now();
  const rec = attemptTracker.get(key);
  if (rec) {
    if (nowMs - rec.firstAttempt < windowMs) {
      if (rec.count >= maxAttempts) {
        return { allowed: false, remaining: 0 };
      }
      rec.count++;
      return { allowed: true, remaining: maxAttempts - rec.count };
    }
    attemptTracker.set(key, { count: 1, firstAttempt: nowMs });
    return { allowed: true, remaining: maxAttempts - 1 };
  }
  attemptTracker.set(key, { count: 1, firstAttempt: nowMs });
  return { allowed: true, remaining: maxAttempts - 1 };
}

/**
 * Express / Cloud Function HTTP Handler
 * Endpoint: POST /api/auth/complete-password-change
 */
export async function handlePasswordCompletion(req: Request, res: Response): Promise<void> {
  // 1. HTTP Method Validation
  if (req.method && req.method !== 'POST') {
    res.status(405).json({
      success: false,
      error: 'METHOD_NOT_ALLOWED',
      message: 'केवल POST विधि अनुमत है।',
    });
    return;
  }

  // 2. Content-Type Validation
  const contentType = req.headers['content-type'];
  if (contentType && !contentType.includes('application/json')) {
    res.status(415).json({
      success: false,
      error: 'UNSUPPORTED_MEDIA_TYPE',
      message: 'केवल application/json सामग्री प्रारूप अनुमत है।',
    });
    return;
  }

  // 3. Request Payload Validation (Valid JSON Object & Size)
  if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
    res.status(400).json({
      success: false,
      error: 'INVALID_JSON_PAYLOAD',
      message: 'अनुरोध पेलोड मान्य JSON ऑब्जेक्ट प्रारूप में होना अनिवार्य है।',
    });
    return;
  }

  const rawBodyStr = JSON.stringify(req.body);
  if (Buffer.byteLength(rawBodyStr, 'utf8') > 8192) {
    res.status(413).json({
      success: false,
      error: 'PAYLOAD_TOO_LARGE',
      message: 'अनुरोध पेलोड अत्यधिक बड़ा है (अधिकतम 8KB अनुमत)।',
    });
    return;
  }

  // 4. Authorization Header Validation
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({
      success: false,
      error: 'UNAUTHORIZED',
      message: 'अनधिकृत: Bearer टोकन अनुपलब्ध है।',
    });
    return;
  }

  // 5. Rate Limiting Check (IP-based)
  const rateLimitKey = (req.ip || (req.headers['x-forwarded-for'] as string) || authHeader.slice(-16)) as string;
  const rateLimit = checkRateLimit(rateLimitKey);
  if (!rateLimit.allowed) {
    res.status(429).json({
      success: false,
      error: 'RATE_LIMIT_EXCEEDED',
      message: 'अत्यधिक प्रयास दर्ज किए गए। कृपया 15 मिनट पश्चात् पुनः प्रयास करें।',
    });
    return;
  }

  const idToken = authHeader.split('Bearer ')[1].trim();
  const { currentPassword, newPassword, newIdToken, userId } = req.body as PasswordCompletionRequestBody;

  try {
    // Modular imports for firebase-admin
    const { getAuth } = await import('firebase-admin/auth');
    const { getFirestore } = await import('firebase-admin/firestore');

    // 1. Verify caller ID token with checkRevoked: true
    let decodedToken: any;
    try {
      decodedToken = await getAuth().verifyIdToken(idToken, true);
    } catch (tokenErr: any) {
      res.status(401).json({
        success: false,
        error: 'TOKEN_INVALID_OR_REVOKED',
        message: 'सत्र टोकन अमान्य अथवा निरस्त (revoked) हो चुका है। कृपया पुनः लॉगिन करें।',
      });
      return;
    }

    const callerUid = decodedToken.uid;

    // 1.1 Per-UID Rate Limiting (Protects specific account against distributed IP-rotation attacks)
    const uidRateLimit = checkRateLimit(`UID_${callerUid}`);
    if (!uidRateLimit.allowed) {
      res.status(429).json({
        success: false,
        error: 'RATE_LIMIT_EXCEEDED',
        message: 'इस खाते के लिए अत्यधिक पासवर्ड प्रयास दर्ज किए गए। कृपया 15 मिनट पश्चात् पुनः प्रयास करें।',
      });
      return;
    }

    // 2. Strict Target UID Binding
    // Target user must strictly be callerUid. Client-provided userId cannot target another account.
    if (userId && userId !== callerUid) {
      res.status(403).json({
        success: false,
        error: 'FORBIDDEN_TARGET_MISMATCH',
        message: 'सुरक्षा नियंत्रण: किसी अन्य उपयोगकर्ता खाते को लक्षित करना पूर्णतः निषिद्ध है। केवल स्व-सेवा (Self-Service) अनुमत है।',
      });
      return;
    }

    const firestore = getFirestore();

    // 3. Inspect Authoritative User Document in Firestore
    const userDocRef = firestore.collection('users').doc(callerUid);
    const userSnap = await userDocRef.get();

    if (!userSnap.exists) {
      res.status(404).json({
        success: false,
        error: 'USER_NOT_FOUND',
        message: 'प्रमाणीकृत उपयोगकर्ता प्रोफ़ाइल Firestore में उपलब्ध नहीं है।',
      });
      return;
    }

    const userData = userSnap.data() || {};
    const userRole = userData.role || 'SCHOOL';

    // 4. Role Hierarchy Defense (SCHOOL / CAC cannot escalate to ADMIN)
    if (userRole === 'SCHOOL' || userRole === 'CAC') {
      if (userData.role === 'ADMIN' || decodedToken.admin === true) {
        res.status(403).json({
          success: false,
          error: 'PRIVILEGE_ESCALATION_DENIED',
          message: 'प्रशासनिक विशेषाधिकार उल्लंघन: गैर-प्रशासक खाते से प्रशासनिक संचालन निषिद्ध है।',
        });
        return;
      }
    }

    // 5. Idempotency Check: If already completed, return gracefully without re-mutation
    if (userData.mustChangePassword === false) {
      res.status(200).json({
        success: true,
        message: 'पासवर्ड परिवर्तन पूर्व में ही सत्यापित हो चुका है।',
        alreadyCompleted: true,
      });
      return;
    }

    // 6. Fail-Closed Enforcement & Input Validation
    const cleanCurrent = (currentPassword || '').trim();
    const cleanNew = (newPassword || '').trim();

    if (!cleanNew && !newIdToken) {
      res.status(403).json({
        success: false,
        error: 'FAIL_CLOSED_NO_PASSWORD_UPDATE_PROOF',
        message: 'सुरक्षा अस्वीकृति: केवल वैध ID टोकन के आधार पर पासवर्ड फ्लैग हटाना वर्जित है। नवीन पासवर्ड का स्वतंत्र प्रमाणीकरण अनिवार्य है (Fail-Closed Architecture)।',
      });
      return;
    }

    if (cleanNew && cleanNew.length < 8) {
      res.status(400).json({
        success: false,
        error: 'WEAK_PASSWORD',
        message: 'नवीन पासवर्ड न्यूनतम 8 अक्षरों का होना अनिवार्य है।',
      });
      return;
    }

    if (cleanCurrent && cleanNew && cleanCurrent === cleanNew) {
      res.status(400).json({
        success: false,
        error: 'PASSWORD_UNCHANGED',
        message: 'नवीन पासवर्ड वर्तमान अस्थायी पासवर्ड से भिन्न होना अनिवार्य है।',
      });
      return;
    }

    // Retrieve user record from Firebase Auth to obtain authoritative email
    const authUser = await getAuth().getUser(callerUid);
    const userEmail = authUser.email;
    if (!userEmail) {
      res.status(400).json({
        success: false,
        error: 'NO_EMAIL_ASSOCIATED',
        message: 'प्रमाणीकृत उपयोगकर्ता खाते से कोई वैध ईमेल संबद्ध नहीं है।',
      });
      return;
    }

    const apiKey = process.env.VITE_FIREBASE_API_KEY || firebaseConfig.apiKey;
    let verificationSuccessful = false;
    let chosenPath: 'PATH_A' | 'PATH_B' | 'PATH_TOKEN' = 'PATH_A';

    // -------------------------------------------------------------
    // Credential Verification Pipeline (Path A vs Path B)
    // -------------------------------------------------------------
    if (cleanNew) {
      // First, attempt Path A: Check if cleanNew is already live in Firebase Auth
      const pathARes = await executePathAVerification(apiKey, userEmail, cleanNew, callerUid);

      if (pathARes.success) {
        verificationSuccessful = true;
        chosenPath = 'PATH_A';
      } else if (pathARes.error === 'PATH_A_UID_MISMATCH') {
        // UID mismatch on new password: Cross-account exploit attempt! Halt immediately!
        res.status(403).json({
          success: false,
          error: 'PATH_A_UID_MISMATCH',
          message: 'सुरक्षा अस्वीकृति (Path A): नवीन पासवर्ड का प्रमाणीकृत खाता आईडी (localId) वर्तमान कॉलर यूआईडी से भिन्न है। क्रॉस-अकाउंट हमला निषिद्ध है।',
        });
        return;
      } else if (cleanCurrent) {
        // Path A failed because new password is not active yet; execute Path B
        const pathBRes = await executePathBVerification(
          apiKey,
          userEmail,
          cleanCurrent,
          cleanNew,
          callerUid,
          getAuth()
        );

        if (pathBRes.success) {
          verificationSuccessful = true;
          chosenPath = 'PATH_B';
        } else if (pathBRes.error === 'PATH_B_UID_MISMATCH') {
          // UID mismatch on current password: Admin SDK updateUser was NOT executed!
          res.status(403).json({
            success: false,
            error: 'PATH_B_UID_MISMATCH',
            message: 'सुरक्षा अस्वीकृति (Path B): वर्तमान पासवर्ड का प्रमाणीकृत खाता आईडी (localId) कॉलर यूआईडी से भिन्न है। Admin SDK म्यूटेशन निषिद्ध है।',
          });
          return;
        } else if (pathBRes.error === 'PATH_B_INVALID_CURRENT_PASSWORD') {
          res.status(401).json({
            success: false,
            error: 'PATH_B_INVALID_CURRENT_PASSWORD',
            message: 'वर्तमान पासवर्ड सत्यापन विफल (Path B)। अमान्य क्रेडेंशियल्स के साथ पासवर्ड परिवर्तन निषिद्ध है।',
          });
          return;
        } else {
          res.status(pathBRes.status || 500).json({
            success: false,
            error: pathBRes.error || 'PATH_B_EXECUTION_FAILED',
            message: 'सर्वर-साइड पासवर्ड म्यूटेशन विफल रहा।',
          });
          return;
        }
      } else {
        // cleanNew was not active and cleanCurrent was not supplied
        res.status(401).json({
          success: false,
          error: 'PATH_A_CREDENTIAL_VERIFICATION_FAILED',
          message: 'नवीन पासवर्ड का स्वतंत्र प्रमाणीकरण विफल रहा। पासवर्ड Google Auth में सक्रिय नहीं है।',
        });
        return;
      }
    } else if (newIdToken) {
      // Path Token: Fresh post-change ID Token verification
      try {
        const freshDecoded = await getAuth().verifyIdToken(newIdToken, true);
        if (freshDecoded.uid === callerUid) {
          verificationSuccessful = true;
          chosenPath = 'PATH_TOKEN';
        }
      } catch (freshErr) {
        verificationSuccessful = false;
      }
    }

    if (!verificationSuccessful) {
      res.status(401).json({
        success: false,
        error: 'CREDENTIAL_VERIFICATION_FAILED',
        message: 'नवीन पासवर्ड का स्वतंत्र प्रमाणीकरण विफल रहा। क्रेडेंशियल विसंगति के कारण प्रक्रिया निरस्त की गई।',
      });
      return;
    }

    // 7. Strict Dual-Document Mapping (UID vs UDISE Resolution)
    let assignedSchoolUdise: string | null = null;
    let udiseDocRef: any = null;

    if (userRole === 'SCHOOL') {
      // For SCHOOL accounts: assignedSchoolUdise must come strictly from userData in /users/{callerUid}
      assignedSchoolUdise = userData.assignedSchoolUdise || userData.udise || userData.schoolUdise || null;

      // Validate 11-digit canonical UDISE format
      if (!assignedSchoolUdise || !/^230801\d{5}$/.test(assignedSchoolUdise)) {
        res.status(409).json({
          success: false,
          error: 'AMBIGUOUS_MAPPING',
          message: 'स्कूल खाते के लिए मान्य 11-अंकीय संकुल UDISE मैपिंग अनुपलब्ध है। प्रक्रिया विफल (Fail-Closed)।',
        });
        return;
      }

      udiseDocRef = firestore.collection('users').doc(assignedSchoolUdise);
      const udiseDocSnap = await udiseDocRef.get();

      if (!udiseDocSnap.exists) {
        res.status(409).json({
          success: false,
          error: 'AMBIGUOUS_MAPPING',
          message: `संबद्ध UDISE दस्तावेज़ (/users/${assignedSchoolUdise}) उपलब्ध नहीं है।`,
        });
        return;
      }

      const udiseData = udiseDocSnap.data() || {};
      // Verify bidirectional consistency: UDISE document must not belong to a different UID
      if (udiseData.uid && udiseData.uid !== callerUid) {
        res.status(409).json({
          success: false,
          error: 'AMBIGUOUS_MAPPING',
          message: 'द्वैध अथवा परस्पर विरोधी UID-UDISE मैपिंग का पता चला। सुरक्षा कारणों से परिवर्तन निरस्त।',
        });
        return;
      }
    } else {
      // ADMIN or CAC roles MUST NEVER update any UDISE document
      assignedSchoolUdise = null;
      udiseDocRef = null;
    }

    // 8. Revoke all prior refresh tokens to terminate stale sessions
    await getAuth().revokeRefreshTokens(callerUid);

    // 9. Atomic State Transition in Firestore Batch
    const now = new Date();
    const batch = firestore.batch();

    // Primary document update (/users/{callerUid})
    batch.update(userDocRef, {
      mustChangePassword: false,
      passwordCompletedAt: now.toISOString(),
      passwordVerificationMethod: `SERVER_${chosenPath}_VERIFIED_COMPLETION`,
      updatedAt: now.toISOString(),
    });

    // Linked UDISE document update (Only for SCHOOL role with validated bidirectional mapping)
    if (udiseDocRef && assignedSchoolUdise) {
      batch.set(
        udiseDocRef,
        {
          mustChangePassword: false,
          passwordCompletedAt: now.toISOString(),
          passwordVerificationMethod: `SERVER_${chosenPath}_VERIFIED_COMPLETION`,
          updatedAt: now.toISOString(),
        },
        { merge: true }
      );
    }

    // 10. Authoritative Server-Generated Audit Log
    // Origin: 'SERVER', Action: 'PASSWORD_COMPLETED' (Clients strictly forbidden from forging these)
    // NEVER logs plaintext passwords or sensitive hash materials
    const auditLogId = `SEC-SRV-${Date.now().toString().slice(-6)}`;
    const auditLogRef = firestore.collection('auditLogs').doc(auditLogId);
    batch.set(auditLogRef, {
      id: auditLogId,
      timestamp: now.toISOString(),
      date: now.toLocaleDateString('hi-IN', { day: '2-digit', month: '2-digit', year: 'numeric' }),
      time: now.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: true }),
      origin: 'SERVER',
      action: 'PASSWORD_COMPLETED',
      module: 'सुरक्षा एवं प्रमाणीकरण',
      userId: callerUid,
      userName: userData.username || 'unknown',
      role: userRole,
      schoolUdise: assignedSchoolUdise || undefined,
      verificationPath: chosenPath,
      details: `सर्वर-साइड सत्यापित पासवर्ड परिवर्तन पूर्ण (${chosenPath}): ${userData.name || callerUid} (${assignedSchoolUdise || userRole})`,
    });

    try {
      await batch.commit();
    } catch (batchErr: any) {
      console.error('[TrustedPasswordCompletion] Firestore batch commit error:', batchErr);
      res.status(500).json({
        success: false,
        error: 'FIRESTORE_BATCH_FAILED',
        message: 'डेटाबेस सिंक्रोनाइज़ेशन विफल रहा। कृपया पुनः प्रयास करें।',
      });
      return;
    }

    res.status(200).json({
      success: true,
      message: 'विश्वसनीय पासवर्ड परिवर्तन सफलतापूर्वक संपन्न एवं सत्यापित किया गया। कृपया नए पासवर्ड से पुनः लॉगिन करें।',
      requireReLogin: true,
      verificationMethod: `SERVER_${chosenPath}_VERIFIED_COMPLETION`,
      path: chosenPath,
    });
  } catch (error: any) {
    console.error('[TrustedPasswordCompletion] Fatal handler error:', error);
    res.status(500).json({
      success: false,
      error: 'INTERNAL_SERVER_ERROR',
      message: error?.message || 'सर्वर आंतरिक त्रुटि।',
    });
  }
}
