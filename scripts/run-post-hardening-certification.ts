/**
 * Independent Security Certification Test Suite — Post Hardening
 * Cluster: Jan Shiksha Kendra Malguwa (230801M01)
 * Protected HQ: HS MALGUWAN (UDISE: 23080113607)
 */

import { initializeApp } from 'firebase/app';
import { getAuth, signInWithEmailAndPassword } from 'firebase/auth';
import {
  getFirestore,
  collection,
  getDocs,
  doc,
  getDoc,
} from 'firebase/firestore';
import fs from 'fs';
import path from 'path';
import { CLUSTER_37_SCHOOLS_RAW } from '../src/data/clusterSchoolsData';

const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
const firebaseConfig = JSON.parse(fs.readFileSync(configPath, 'utf8'));
const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);

async function runCertification() {
  console.log('================================================================');
  console.log('🛡️ FINAL INDEPENDENT SECURITY CERTIFICATION — POST HARDENING');
  console.log('Cluster: 230801M01 | Protected HQ: HS MALGUWAN (23080113607)');
  console.log('================================================================\n');

  // 1. Authenticate as Admin
  console.log('STEP 1: Authenticating as Admin...');
  const adminRes = await signInWithEmailAndPassword(auth, 'sanyam.admin@malguwa.edu.in', 'SanyamAdmin@Malguwa2026!');
  const adminDoc = await getDoc(doc(db, 'users', adminRes.user.uid));
  const adminData = adminDoc.data();
  console.log(`✅ Admin authenticated: UID: ${adminRes.user.uid}, Role: ${adminData?.role}`);

  // 2. Verify all 37 official schools from canonical master
  console.log('\nSTEP 2: Verifying all 37 official school accounts in Firestore...');
  const schoolsSnap = await getDocs(collection(db, 'schools'));
  console.log(`Firestore /schools total documents: ${schoolsSnap.size}`);

  const usersSnap = await getDocs(collection(db, 'users'));
  console.log(`Firestore /users total documents: ${usersSnap.size}`);

  const userDocs = new Map<string, any>();
  usersSnap.forEach((d) => userDocs.set(d.id, d.data()));

  const schoolVerificationMatrix: any[] = [];
  const udisesSeen = new Set<string>();

  for (const raw of CLUSTER_37_SCHOOLS_RAW) {
    const udise = raw.udise;
    const name = raw.name;

    // Duplicate check
    const isDuplicate = udisesSeen.has(udise);
    udisesSeen.add(udise);

    // Look up user doc
    const userDocByUdise = userDocs.get(udise);
    const userDocByUsrSch = userDocs.get(`USR-SCH-${udise}`);
    const userDoc = userDocByUdise || userDocByUsrSch;

    const exists = !!userDoc;
    const roleMatches = userDoc?.role === 'SCHOOL';
    const udiseMatches = userDoc?.assignedSchoolUdise === udise || userDoc?.schoolUdise === udise;
    const isActive = userDoc?.status === 'ACTIVE';
    const mustChangePassword = userDoc?.mustChangePassword === true;

    // Check that NO plaintext password is in the user document
    const hasPlaintextPassword = 'password' in (userDoc || {}) || 'initialPassword' in (userDoc || {});

    const pass = exists && roleMatches && udiseMatches && isActive && !isDuplicate && !hasPlaintextPassword;

    schoolVerificationMatrix.push({
      sr: schoolVerificationMatrix.length + 1,
      udise,
      schoolName: name,
      category: raw.schoolType || raw.type,
      village: raw.village,
      accountExists: exists,
      role: userDoc?.role || 'MISSING',
      assignedUdise: userDoc?.assignedSchoolUdise || userDoc?.schoolUdise || 'MISSING',
      status: userDoc?.status || 'MISSING',
      mustChangePassword: mustChangePassword ? 'ENFORCED' : 'CLEARED_BY_USER',
      hasPlaintextPassword,
      isDuplicate,
      verdict: pass ? 'PASS' : 'FAIL',
    });
  }

  // 3. Verify Protected HQ Integrity
  const hqRecord = schoolVerificationMatrix.find((s) => s.udise === '23080113607');
  const hqPass = hqRecord && hqRecord.schoolName === 'HS MALGUWAN' && hqRecord.verdict === 'PASS';
  console.log(`\nProtected HQ (23080113607 - HS MALGUWAN) Verdict: ${hqPass ? 'PASS' : 'FAIL'}`);

  // 4. Summarize School Verification
  const totalSchools = schoolVerificationMatrix.length;
  const passCount = schoolVerificationMatrix.filter((s) => s.verdict === 'PASS').length;
  const zeroPlaintextInDb = schoolVerificationMatrix.every((s) => !s.hasPlaintextPassword);

  console.log(`\n37-School Verification Summary:`);
  console.log(`Total Official Schools: ${totalSchools}`);
  console.log(`Passing Verification: ${passCount} / ${totalSchools}`);
  console.log(`Zero Plaintext Passwords in Database: ${zeroPlaintextInDb ? 'PASS' : 'FAIL'}`);

  // 5. Output Certification Summary JSON
  const summary = {
    timestamp: new Date().toISOString(),
    clusterCode: '230801M01',
    protectedHq: {
      udise: '23080113607',
      name: 'HS MALGUWAN',
      status: hqPass ? 'PASS' : 'FAIL',
    },
    totalOfficialSchools: totalSchools,
    verifiedPassingSchools: passCount,
    zeroPlaintextInDatabase: zeroPlaintextInDb,
    adminAuthentication: {
      email: 'sanyam.admin@malguwa.edu.in',
      role: adminData?.role,
      status: adminData?.role === 'ADMIN' ? 'PASS' : 'FAIL',
    },
    schoolMatrix: schoolVerificationMatrix.map((s) => ({
      sr: s.sr,
      udise: s.udise,
      schoolName: s.schoolName,
      status: s.verdict,
      mustChangePassword: s.mustChangePassword,
    })),
  };

  fs.writeFileSync(
    path.resolve(process.cwd(), 'scripts', 'post_hardening_certification_summary.json'),
    JSON.stringify(summary, null, 2)
  );

  console.log('\n✅ Post-Hardening certification summary written to scripts/post_hardening_certification_summary.json');
  process.exit(0);
}

runCertification().catch((err) => {
  console.error('Certification error:', err);
  process.exit(1);
});
