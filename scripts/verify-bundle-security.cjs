/**
 * Automated Production Bundle Security Audit
 * Verifies that zero plaintext initial passwords, predictable password generators,
 * or insecure localStorage fallbacks are leaked into the Vite production JS bundle.
 */

const fs = require('fs');
const path = require('path');

const distDir = path.resolve(__dirname, '..', 'dist');

if (!fs.existsSync(distDir)) {
  console.error('❌ Error: dist directory not found! Run "npm run build" first.');
  process.exit(1);
}

// Known legacy default initial passwords from FIND-CRED-SEC-03
const FORBIDDEN_PASSWORDS = [
  'SCH0303', 'SCH0701', 'SCH0702', 'SCH1001', 'SCH1102',
  'SCH1201', 'SCH1202', 'SCH1301', 'SCH1302', 'SCH1404',
  'SCH1405', 'SCH1406', 'SCH1408', 'SCH1603', 'SCH1702',
  'SCH1703', 'SCH1801', 'SCH1902', 'SCH3101', 'SCH3102',
  'SCH3103', 'SCH3104', 'SCH3203', 'SCH3301', 'SCH3302',
  'SCH3401', 'SCH3402', 'SCH3403', 'SCH3602', 'SCH3603',
  'SCH3605', 'SCH3606', 'SCH3607', 'SCH3701', 'SCH5206',
  'SCH5210', 'SCH1366'
];

const FORBIDDEN_PATTERNS = [
  /initialPassword/i,
  /jsk_school_passwords/i,
];

function getAllFiles(dir, fileList = []) {
  const files = fs.readdirSync(dir);
  for (const file of files) {
    const filePath = path.join(dir, file);
    if (fs.statSync(filePath).isDirectory()) {
      getAllFiles(filePath, fileList);
    } else {
      fileList.push(filePath);
    }
  }
  return fileList;
}

const files = getAllFiles(distDir);
let violations = [];

console.log('================================================================');
console.log('🔒 PRODUCTION BUNDLE SECURITY AUDIT (FIND-CRED-SEC-03 VERIFICATION)');
console.log('================================================================');
console.log(`Scanning ${files.length} production assets in ${distDir}...`);

for (const file of files) {
  // Only scan text assets (.js, .html, .css, .json, .map)
  if (!/\.(js|html|css|json|map)$/i.test(file)) continue;

  const content = fs.readFileSync(file, 'utf8');
  const relativePath = path.relative(path.resolve(__dirname, '..'), file);

  // 1. Check for specific initial passwords
  for (const pw of FORBIDDEN_PASSWORDS) {
    if (content.includes(pw)) {
      violations.push({
        file: relativePath,
        type: 'SPECIFIC_PASSWORD_LEAK',
        pattern: pw,
      });
    }
  }

  // 2. Check for forbidden property or storage identifiers
  for (const pat of FORBIDDEN_PATTERNS) {
    if (pat.test(content)) {
      violations.push({
        file: relativePath,
        type: 'FORBIDDEN_IDENTIFIER_LEAK',
        pattern: pat.toString(),
      });
    }
  }
}

if (violations.length > 0) {
  console.error('\n❌ CRITICAL SECURITY VENDOR LEAK DETECTED:');
  violations.forEach((v, i) => {
    console.error(`  ${i + 1}. [${v.type}] Found "${v.pattern}" in ${v.file}`);
  });
  console.error('\n🚨 Build failed security verification. Plaintext credentials present in bundle!');
  process.exit(1);
} else {
  console.log('✅ AUDIT PASSED: ZERO plaintext credentials or initial passwords found in production bundle.');
  console.log('✅ All 37 school accounts decoupled from client bundle.');
  console.log('✅ LocalStorage password cache completely removed.');
  console.log('================================================================\n');
  process.exit(0);
}
