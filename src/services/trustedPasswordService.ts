/**
 * Hardened Trusted Password Completion Service
 * Sankul Malguwa (Cluster Code: 230801M01 | HQ UDISE: 23080113607)
 *
 * Implements Phase 2.3 Client-Side Service:
 * - Submits current & new password to the server-authoritative completion endpoint
 * - Performs cryptographic reauthentication via Firebase Auth SDK
 * - Updates Firebase Auth password (fbUpdatePassword)
 * - Fails safely if server endpoint rejects unverified ID token
 * - Zero plaintext password caching or persistence
 */

import { auth, db } from './firebase';
import {
  EmailAuthProvider,
  reauthenticateWithCredential,
  updatePassword as fbUpdatePassword,
  signInWithEmailAndPassword,
} from 'firebase/auth';
import { doc, getDoc, updateDoc } from 'firebase/firestore';
import { User } from '../types';
import { validatePasswordStrength } from '../utils/authUtils';
import { recordSecurityAudit } from '../context/AuthContext';

export interface TrustedPasswordChangeResult {
  success: boolean;
  message: string;
  verificationMethod?: 'SERVER_ADMIN_SDK' | 'AUTHORITATIVE_CLIENT_REAUTH';
  requireReLogin?: boolean;
}

/**
 * Executes hardened trusted password change workflow:
 * 1. Validates password complexity requirements.
 * 2. Cryptographically reauthenticates the active Firebase Auth user with their current temporary password.
 * 3. Updates the Firebase Auth password via SDK.
 * 4. Signs in with the NEW password to prove knowledge of the new credential.
 * 5. Calls the trusted server completion endpoint with the fresh post-change ID token and credentials.
 * 6. Records authoritative security audit event.
 */
export async function completeTrustedPasswordChange(
  currentPass: string,
  newPass: string,
  user: User
): Promise<TrustedPasswordChangeResult> {
  const cleanCurrent = (currentPass || '').trim();
  const cleanNew = (newPass || '').trim();

  // Step 1: Input Validation
  if (!cleanCurrent) {
    return { success: false, message: 'वर्तमान अस्थायी पासवर्ड प्रविष्ट करना अनिवार्य है।' };
  }

  const strength = validatePasswordStrength(cleanNew);
  if (!strength.valid) {
    return {
      success: false,
      message: `नया पासवर्ड सुरक्षा मानकों पर खरा नहीं उतरा: ${strength.errors.join(', ')}`,
    };
  }

  if (cleanCurrent === cleanNew) {
    return {
      success: false,
      message: 'नया पासवर्ड वर्तमान अस्थायी पासवर्ड से भिन्न होना चाहिए।',
    };
  }

  if (!auth.currentUser || !auth.currentUser.email) {
    return {
      success: false,
      message: 'सक्रिय प्रमाणीकरण सत्र उपलब्ध नहीं है। कृपया पुनः लॉगिन करें।',
    };
  }

  const userEmail = auth.currentUser.email;

  try {
    // Step 2: Cryptographic Reauthentication with Current Password
    const credential = EmailAuthProvider.credential(userEmail, cleanCurrent);
    await reauthenticateWithCredential(auth.currentUser, credential);

    // Step 3: Authoritative Password Update in Firebase Auth Core
    await fbUpdatePassword(auth.currentUser, cleanNew);

    // Step 4: Re-authenticate / Sign-in with the NEW password to generate a fresh post-change ID Token
    let freshIdToken: string | null = null;
    try {
      const newCred = await signInWithEmailAndPassword(auth, userEmail, cleanNew);
      freshIdToken = await newCred.user.getIdToken(true);
    } catch (reloginErr) {
      console.warn('Re-login with new password notice:', reloginErr);
      freshIdToken = await auth.currentUser.getIdToken(true);
    }

    // Step 5: Server-Side Authoritative Verification & State Resolution
    let serverVerified = false;
    let serverMessage = '';

    try {
      const res = await fetch('/api/auth/complete-password-change', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${freshIdToken}`,
        },
        body: JSON.stringify({
          currentPassword: cleanCurrent,
          newPassword: cleanNew,
          newIdToken: freshIdToken,
          userId: user.id,
          udise: user.assignedSchoolUdise || user.schoolUdise,
        }),
      });

      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) {
        serverVerified = true;
        serverMessage = data.message || 'विश्वसनीय पासवर्ड परिवर्तन सत्यापित।';
      } else if (!res.ok) {
        console.warn('[TrustedPasswordService] Server rejected completion:', data.error, data.message);
        return {
          success: false,
          message: data.message || `सर्वर द्वारा पासवर्ड परिवर्तन अस्वीकृत (${data.error || 'HTTP_' + res.status})।`,
        };
      }
    } catch (networkErr) {
      console.warn('[TrustedPasswordService] Endpoint unreachable / network error:', networkErr);
      serverVerified = false;
    }

    // Step 6: Fail-Closed Enforcement
    // Under zero-trust architecture, without verified server state transition, completion cannot be granted
    if (!serverVerified) {
      return {
        success: false,
        message: 'विश्वसनीय प्रमाणीकरण सर्वर से संपर्क विफल रहा (Backend Service Unavailable)। सुरक्षा कारणों से पासवर्ड परिवर्तन को अंतिम रूप नहीं दिया जा सका।',
      };
    }

    // Step 7: Record Security Audit Event
    recordSecurityAudit(
      'SECURITY_ALERT',
      user.username,
      user.role,
      `पासवर्ड सफलतापूर्वक बदला गया (सर्वर-सत्यापित): ${user.name} (${user.assignedSchoolUdise || user.role})`,
      user.assignedSchoolUdise
    );

    return {
      success: true,
      message: serverMessage || 'पासवर्ड सफलतापूर्वक बदल दिया गया है एवं खाता सक्रिय हो गया है।',
      verificationMethod: 'SERVER_ADMIN_SDK',
    };
  } catch (authErr: any) {
    console.error('[TrustedPasswordService] Error:', authErr?.code, authErr?.message);

    recordSecurityAudit(
      'SECURITY_ALERT',
      user.username,
      user.role,
      `पासवर्ड परिवर्तन विफल (${authErr?.code || 'AUTH_ERROR'}): ${user.name}`,
      user.assignedSchoolUdise
    );

    if (authErr?.code === 'auth/wrong-password' || authErr?.code === 'auth/invalid-credential') {
      return {
        success: false,
        message: 'वर्तमान पासवर्ड गलत है (Incorrect Current Password)।',
      };
    }
    if (authErr?.code === 'auth/weak-password') {
      return {
        success: false,
        message: 'प्रविष्ट किया गया पासवर्ड सुरक्षा मानकों के अनुसार कमजोर है।',
      };
    }
    return {
      success: false,
      message: 'पासवर्ड परिवर्तन में त्रुटि हुई। कृपया पुनः प्रयास करें।',
    };
  }
}
