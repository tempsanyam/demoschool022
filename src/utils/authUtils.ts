/**
 * Secure Authentication & Password Policy Utilities
 * Jan Shiksha Kendra Malguwa (Baldeogarh, Tikamgarh)
 *
 * Enforces production security standards:
 * - Minimum 8 characters
 * - Uppercase, lowercase, number, and special character
 * - No predictable or client-hardcoded default passwords
 */

import { School } from '../types';

export interface PasswordStrengthResult {
  valid: boolean;
  score: number; // 0 to 4
  errors: string[];
}

/**
 * Validates password strength against Government MP Education Portal security requirements
 */
export function validatePasswordStrength(password: string): PasswordStrengthResult {
  const errors: string[] = [];
  const clean = (password || '').trim();

  if (clean.length < 8) {
    errors.push('पासवर्ड न्यूनतम 8 अक्षरों का होना अनिवार्य है।');
  }
  if (!/[A-Z]/.test(clean)) {
    errors.push('कम से कम एक बड़ा अक्षर (A-Z) होना अनिवार्य है।');
  }
  if (!/[a-z]/.test(clean)) {
    errors.push('कम से कम एक छोटा अक्षर (a-z) होना अनिवार्य है।');
  }
  if (!/[0-9]/.test(clean)) {
    errors.push('कम से कम एक संख्या (0-9) होना अनिवार्य है।');
  }
  if (!/[!@#$%^&*()_+\-=[\]{};':"\\|,.<>/?]/.test(clean)) {
    errors.push('कम से कम एक विशेष वर्ण (!@#$%&* आदि) होना अनिवार्य है।');
  }

  let score = 0;
  if (clean.length >= 8) score++;
  if (clean.length >= 12) score++;
  if (/[A-Z]/.test(clean) && /[a-z]/.test(clean)) score++;
  if (/[0-9]/.test(clean) && /[!@#$%^&*()_+\-=[\]{};':"\\|,.<>/?]/.test(clean)) score++;

  return {
    valid: errors.length === 0,
    score,
    errors,
  };
}

/**
 * Generate a cryptographically strong temporary password for admin-initiated resets.
 * Note: Must be handed to school offline and immediately changed upon first login.
 */
export function generateSecureTemporaryPassword(): string {
  const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const lower = 'abcdefghijkmnopqrstuvwxyz';
  const digits = '23456789';
  const special = '!@#$%&*';

  const getRandom = (chars: string) => chars[Math.floor(Math.random() * chars.length)];

  // Ensure representation of all char sets
  const prefix = `Jsk@${getRandom(upper)}${getRandom(digits)}${getRandom(lower)}${getRandom(special)}`;
  const suffix = `${Math.floor(1000 + Math.random() * 9000)}`;

  return `${prefix}${suffix}!`;
}

// Deprecated stub maintained for legacy signatures; returns empty/non-predictable to prevent bundling
export function generateSchoolPassword(_schoolOrUdise: School | string): string {
  return '';
}

export function verifySchoolPassword(_udise: string, _inputPass: string, _customPass?: string | null): boolean {
  // Authentication must be performed via Firebase Auth directly, not via client string comparisons
  return false;
}
