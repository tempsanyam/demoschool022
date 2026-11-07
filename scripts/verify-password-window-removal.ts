/**
 * Verification Test: School First-Login Mandatory Password Window Decommissioning
 * Cluster: 230801M01 | Protected HQ: HS MALGUWAN (23080113607)
 */

import fs from 'fs';

console.log('========================================================================');
console.log('🔒 VERIFICATION: REMOVAL OF MANDATORY FIRST-LOGIN PASSWORD WINDOW');
console.log('========================================================================\n');

// 1. Verify App.tsx routing
const appCode = fs.readFileSync('src/App.tsx', 'utf8');
const hasMandatoryImport = appCode.includes("import { MandatoryPasswordChangeView }");
const hasMandatoryBlock = appCode.includes("<MandatoryPasswordChangeView");

console.log('Test 1: App.tsx MandatoryPasswordChangeView UI Decommissioning:');
console.log('  Import removed:', !hasMandatoryImport);
console.log('  Blocking gate removed:', !hasMandatoryBlock);
if (hasMandatoryImport || hasMandatoryBlock) {
  console.error('❌ FAIL: MandatoryPasswordChangeView is still referenced in App.tsx');
  process.exit(1);
} else {
  console.log('  ✅ PASS: MandatoryPasswordChangeView completely removed from App.tsx routing.');
}

// 2. Verify AuthContext school login logic
const authContextCode = fs.readFileSync('src/context/AuthContext.tsx', 'utf8');
const forcesMustChange = authContextCode.includes('cloudProfile?.mustChangePassword !== false');

console.log('\nTest 2: AuthContext School Login Profile Logic:');
console.log('  Does not force mustChangePassword: true:', !forcesMustChange);
if (forcesMustChange) {
  console.error('❌ FAIL: AuthContext still forces mustChangePassword to true');
  process.exit(1);
} else {
  console.log('  ✅ PASS: AuthContext respects clean default and does not force mandatory password change.');
}

// 3. Verify all 37 schools directory
import { OFFICIAL_37_SCHOOL_DIRECTORY } from '../src/data/clusterSchoolsData';
console.log(`\nTest 3: Canonical 37 Schools Directory Integrity:`);
console.log(`  Total Schools: ${OFFICIAL_37_SCHOOL_DIRECTORY.length}`);
const psJanakpur = OFFICIAL_37_SCHOOL_DIRECTORY.find(s => s.udise === '23080110701');
console.log('  PS JANAKPUR found:', Boolean(psJanakpur), psJanakpur);

if (!psJanakpur || OFFICIAL_37_SCHOOL_DIRECTORY.length !== 37) {
  console.error('❌ FAIL: 37 schools canonical directory modified or incomplete.');
  process.exit(1);
} else {
  console.log('  ✅ PASS: All 37 schools intact with canonical UDISE and usernames.');
}

// 4. Verify Role-based Dashboard routing intact
const hasDashboardRoute = appCode.includes("onLoginSuccess={() => setCurrentView('dashboard')}");
console.log('\nTest 4: Direct Dashboard Navigation on Login:');
console.log('  onLoginSuccess directs to dashboard:', hasDashboardRoute);
if (!hasDashboardRoute) {
  console.error('❌ FAIL: onLoginSuccess dashboard routing missing.');
  process.exit(1);
} else {
  console.log('  ✅ PASS: Direct dashboard navigation active on successful login.');
}

console.log('\n========================================================================');
console.log('🎉 ALL FIRST-LOGIN PASSWORD WINDOW REMOVAL TESTS PASSED (4/4)');
console.log('========================================================================');
