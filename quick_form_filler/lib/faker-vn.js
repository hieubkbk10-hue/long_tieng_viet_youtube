/**
 * Quick Form Filler Pro — Pure VN & Global Field Classifier & Realistic Generator
 * Zero external dependencies, ES module usable in Content Script, Popup & Node tests.
 */

const VN_PROFILES = [
  { lastName: 'Nguyễn', middleName: 'Minh', firstName: 'Khang' },
  { lastName: 'Trần', middleName: 'Thảo', firstName: 'Vy' },
  { lastName: 'Lê', middleName: 'Hoàng', firstName: 'Nam' },
  { lastName: 'Phạm', middleName: 'Gia', firstName: 'Hân' },
  { lastName: 'Huỳnh', middleName: 'Đức', firstName: 'Anh' },
  { lastName: 'Võ', middleName: 'Ngọc', firstName: 'Linh' },
  { lastName: 'Đặng', middleName: 'Quốc', firstName: 'Bảo' },
  { lastName: 'Bùi', middleName: 'Khánh', firstName: 'Chi' },
  { lastName: 'Đỗ', middleName: 'Nhật', firstName: 'Minh' },
  { lastName: 'Hồ', middleName: 'Phương', firstName: 'Anh' },
  { lastName: 'Ngô', middleName: 'Tuấn', firstName: 'Kiệt' },
  { lastName: 'Dương', middleName: 'Bảo', firstName: 'Ngọc' }
];

const VN_MOBILE_PREFIXES = ['090', '091', '098', '035', '086', '093', '097', '038', '070', '079', '088', '089'];

const VN_LOCATIONS = [
  { street: '45 Lê Lợi', ward: 'Phường Bến Nghé', district: 'Quận 1', city: 'TP. Hồ Chí Minh', postalCode: '700000', provinceCode: '079' },
  { street: '128 Xuân Thủy', ward: 'Phường Dịch Vọng Hậu', district: 'Quận Cầu Giấy', city: 'Hà Nội', postalCode: '100000', provinceCode: '001' },
  { street: '72 Bạch Đằng', ward: 'Phường Hải Châu 1', district: 'Quận Hải Châu', city: 'Đà Nẵng', postalCode: '550000', provinceCode: '048' },
  { street: '210 Nguyễn Văn Linh', ward: 'Phường Tân Phong', district: 'Quận 7', city: 'TP. Hồ Chí Minh', postalCode: '700000', provinceCode: '079' },
  { street: '89 Hai Bà Trưng', ward: 'Phường Võ Thị Sáu', district: 'Quận 3', city: 'TP. Hồ Chí Minh', postalCode: '700000', provinceCode: '079' },
  { street: '15 Lý Thường Kiệt', ward: 'Phường Phan Chu Trinh', district: 'Quận Hoàn Kiếm', city: 'Hà Nội', postalCode: '100000', provinceCode: '001' }
];

const VN_COMPANIES = [
  'Công ty TNHH Công Nghệ Sao Việt',
  'Tập đoàn Giải Pháp Số Minh Long',
  'Công ty CP Thương Mại An Khang',
  'Công ty TNHH Phần Mềm Ánh Dương',
  'Công ty CP Logistics Phương Nam'
];

const VN_JOB_TITLES = [
  'Quản lý sản phẩm',
  'Kỹ sư phần mềm',
  'Trưởng phòng kinh doanh',
  'Chuyên viên vận hành',
  'Chuyên viên thiết kế UI/UX'
];

const EN_PROFILES = [
  { lastName: 'Carter', firstName: 'Alex' },
  { lastName: 'Lin', firstName: 'Maya' },
  { lastName: 'Brooks', firstName: 'Daniel' },
  { lastName: 'Patel', firstName: 'Hannah' },
  { lastName: 'Bennett', firstName: 'Lucas' },
  { lastName: 'Kim', firstName: 'Chloe' },
  { lastName: 'Rivera', firstName: 'Nathan' },
  { lastName: 'Foster', firstName: 'Sophia' }
];

const EN_LOCATIONS = [
  { street: '742 Market Street, Suite 400', ward: 'SoMa', district: 'San Francisco County', city: 'San Francisco, CA', postalCode: '94103' },
  { street: '350 Fifth Avenue, Floor 21', ward: 'Midtown', district: 'Manhattan', city: 'New York, NY', postalCode: '10118' },
  { street: '1100 Congress Ave', ward: 'Downtown', district: 'Travis County', city: 'Austin, TX', postalCode: '78701' },
  { street: '400 Broad Street', ward: 'Bell Town', district: 'King County', city: 'Seattle, WA', postalCode: '98109' }
];

const EN_COMPANIES = [
  'Northstar Labs Inc.',
  'Apex Cloud Systems',
  'BluePeak Digital LLC',
  'Harborline Commerce'
];

const EN_JOB_TITLES = [
  'Product Manager',
  'Senior Software Engineer',
  'Operations Lead',
  'Account Executive'
];

export function removeVietnameseDiacritics(str = '') {
  return String(str)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D');
}

function pick(list, rng) {
  return list[Math.floor(rng() * list.length) % list.length];
}

function randDigits(count, rng) {
  let out = '';
  for (let i = 0; i < count; i++) {
    out += String(Math.floor(rng() * 10) % 10);
  }
  return out;
}

function randInt(min, max, rng) {
  return Math.floor(rng() * (max - min + 1)) + min;
}

export function generatePersonProfile(locale = 'vi', rng = Math.random) {
  const isVi = locale !== 'en';
  const birthYear = randInt(1988, 2001, rng);
  const birthMonth = String(randInt(1, 12, rng)).padStart(2, '0');
  const birthDay = String(randInt(1, 28, rng)).padStart(2, '0');
  const birthDate = `${birthYear}-${birthMonth}-${birthDay}`;
  const suffixNum = randInt(10, 99, rng);

  if (isVi) {
    const p = pick(VN_PROFILES, rng);
    const loc = pick(VN_LOCATIONS, rng);
    const fullName = `${p.lastName} ${p.middleName} ${p.firstName}`;
    const slugFirst = removeVietnameseDiacritics(p.firstName).toLowerCase();
    const slugLast = removeVietnameseDiacritics(p.lastName).toLowerCase();
    const email = `${slugFirst}.${slugLast}${suffixNum}@gmail.com`;
    const username = `${slugFirst}${slugLast}${suffixNum}`;
    const phone = `${pick(VN_MOBILE_PREFIXES, rng)}${randDigits(7, rng)}`;
    const genderCenturyDigit = birthYear >= 2000 ? pick(['2', '3'], rng) : pick(['0', '1'], rng);
    const cccd = `${loc.provinceCode}${genderCenturyDigit}${String(birthYear).slice(-2)}${randDigits(6, rng)}`;
    const taxId = `03${randDigits(8, rng)}`;

    return {
      locale: 'vi',
      fullName,
      firstName: p.firstName,
      lastName: `${p.lastName} ${p.middleName}`,
      email,
      username,
      phone,
      password: 'Demo@2026!',
      street: loc.street,
      ward: loc.ward,
      district: loc.district,
      city: loc.city,
      postalCode: loc.postalCode,
      address: `${loc.street}, ${loc.ward}, ${loc.district}, ${loc.city}`,
      company: pick(VN_COMPANIES, rng),
      jobTitle: pick(VN_JOB_TITLES, rng),
      cccd,
      taxId,
      birthDate,
      url: 'https://demo.saoviet.vn',
      title: 'Yêu cầu tư vấn gói doanh nghiệp',
      note: 'Xin vui lòng liên hệ trong giờ hành chính để xác nhận thông tin đơn hàng.'
    };
  }

  const p = pick(EN_PROFILES, rng);
  const loc = pick(EN_LOCATIONS, rng);
  const fullName = `${p.firstName} ${p.lastName}`;
  const slugFirst = p.firstName.toLowerCase();
  const slugLast = p.lastName.toLowerCase();
  const email = `${slugFirst}.${slugLast}${suffixNum}@example.com`;
  const username = `${slugFirst}${slugLast}${suffixNum}`;
  const area = pick(['415', '212', '512', '206', '312'], rng);
  const phone = `+1-${area}-555-${randDigits(4, rng)}`;
  const cccd = randDigits(12, rng);
  const taxId = `${randDigits(2, rng)}-${randDigits(7, rng)}`;

  return {
    locale: 'en',
    fullName,
    firstName: p.firstName,
    lastName: p.lastName,
    email,
    username,
    phone,
    password: 'Demo@2026!',
    street: loc.street,
    ward: loc.ward,
    district: loc.district,
    city: loc.city,
    postalCode: loc.postalCode,
    address: `${loc.street}, ${loc.city} ${loc.postalCode}`,
    company: pick(EN_COMPANIES, rng),
    jobTitle: pick(EN_JOB_TITLES, rng),
    cccd,
    taxId,
    birthDate,
    url: 'https://example.com/demo',
    title: 'Enterprise plan inquiry',
    note: 'Please reach out during business hours to confirm the onboarding schedule.'
  };
}

function normalizeHint(text = '') {
  return removeVietnameseDiacritics(String(text))
    .toLowerCase()
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function classifyFieldKind(descriptor = {}) {
  const tag = String(descriptor.tagName || 'input').toLowerCase();
  const type = String(descriptor.type || 'text').toLowerCase();
  const ac = normalizeHint(descriptor.autocomplete || '');
  const hint = normalizeHint([
    descriptor.name,
    descriptor.id,
    descriptor.placeholder,
    descriptor.ariaLabel,
    descriptor.labelText
  ].filter(Boolean).join(' '));

  if (tag === 'select') return 'select';
  if (type === 'checkbox') return 'checkbox';
  if (type === 'radio') return 'radio';
  if (type === 'color') return 'color';
  if (type === 'time') return 'time';
  if (type === 'month') return 'month';
  if (type === 'datetime-local') return 'datetime-local';
  if (type === 'range') return 'range';

  if (type === 'password') {
    if (/(confirm|retype|repeat|again|nhap lai|xac nhan)/.test(hint)) {
      return 'confirmPassword';
    }
    return 'password';
  }

  if (type === 'email' || ac === 'email') return 'email';
  if (type === 'url' || ac === 'url') return 'url';

  if (type === 'date' || ac === 'bday') {
    if (/(birth|dob|ngay sinh|sinh nhat|bday)/.test(`${ac} ${hint}`)) {
      return 'birthDate';
    }
    return 'date';
  }

  if (type === 'tel' || ac === 'tel' || ac === 'tel national') {
    if (/(cccd|cmnd|can cuoc|chung minh|national id|identity)/.test(hint)) return 'cccd';
    if (/(otp|pin|xac thuc|verification)/.test(hint)) return 'otp';
    return 'phone';
  }

  // Semantic checks via autocomplete
  if (ac === 'given name') return 'firstName';
  if (ac === 'family name') return 'lastName';
  if (ac === 'name') return 'fullName';
  if (ac === 'username') return 'username';
  if (ac === 'organization') return 'company';
  if (ac === 'organization title') return 'jobTitle';
  if (ac === 'street address') return 'address';
  if (ac === 'address level2') return 'city';
  if (ac === 'postal code') return 'postalCode';
  if (ac === 'one time code') return 'otp';
  if (ac === 'new password' || ac === 'current password') return 'password';

  // Semantic checks via Vietnamese + English labels/names/placeholders
  if (/(confirm password|retype password|nhap lai mat khau|xac nhan mat khau|password confirm)/.test(hint)) {
    return 'confirmPassword';
  }
  if (/\b(mat khau|password|passcode|passwd)\b/.test(hint)) {
    return 'password';
  }
  if (/\b(email|e mail|thu dien tu|gmail)\b/.test(hint)) {
    return 'email';
  }
  if (/(cccd|cmnd|can cuoc|chung minh|id card|national id|identity card|so dinh danh)/.test(hint)) {
    return 'cccd';
  }
  if (/(ma so thue|\bmst\b|tax id|tax code|vat number)/.test(hint)) {
    return 'taxId';
  }
  if (/(so dien thoai|dien thoai|\bsdt\b|phone|mobile|hotline|zalo|tel\b)/.test(hint)) {
    return 'phone';
  }
  if (/\b(otp|ma xac thuc|verification code|ma pin)\b/.test(hint)) {
    return 'otp';
  }
  if (/(ngay sinh|sinh nhat|date of birth|\bdob\b|birthday)/.test(hint)) {
    return 'birthDate';
  }
  if (/(so tien|tong tien|gia ban|don gia|muc luong|ngan sach|amount|price|budget|salary|total|cost|fee|chi phi)/.test(hint)) {
    return 'amount';
  }
  if (/(so luong|\bqty\b|quantity|so nguoi|count)/.test(hint)) {
    return 'quantity';
  }
  if (/(do tuoi|\btuoi\b|\bage\b)/.test(hint)) {
    return 'age';
  }
  if (/(ho va ten|ho ten|full name|fullname|ten khach hang|nguoi nhan|ten nguoi dung|your name|customer name|contact name)/.test(hint)) {
    return 'fullName';
  }
  if (/(first name|firstname|given name|ten rieng)/.test(hint) || /^ten$/.test(hint)) {
    return 'firstName';
  }
  if (/(last name|lastname|family name|surname|ho dem)/.test(hint) || /^ho$/.test(hint)) {
    return 'lastName';
  }
  if (/(ten dang nhap|tai khoan|username|user name|login id)/.test(hint)) {
    return 'username';
  }
  if (/(cong ty|doanh nghiep|to chuc|don vi|company|organization|organisation|business name|shop name)/.test(hint)) {
    return 'company';
  }
  if (/(chuc vu|chuc danh|vi tri|job title|position|designation)/.test(hint)) {
    return 'jobTitle';
  }
  if (/(ma buu dien|ma buu chinh|zip code|zipcode|postal code|postcode|\bzip\b)/.test(hint)) {
    return 'postalCode';
  }
  if (/(phuong xa|phuong|xa\b|ward)/.test(hint)) {
    return 'ward';
  }
  if (/(quan huyen|quan\b|huyen|district)/.test(hint)) {
    return 'district';
  }
  if (/(tinh thanh|thanh pho|\btinh\b|\bcity\b|province|state)/.test(hint)) {
    return 'city';
  }
  if (/(dia chi|so nha|ten duong|address|street|location)/.test(hint)) {
    return 'address';
  }
  if (/(website|trang web|duong dan|lien ket|\burl\b|link|linkedin|github|facebook|portfolio)/.test(hint)) {
    return 'url';
  }
  if (/(ma giam gia|voucher|coupon|promo|ma don|order code|referral)/.test(hint)) {
    return 'code';
  }
  if (/(tieu de|chu de|subject|headline|title)/.test(hint)) {
    return 'title';
  }
  if (/(ghi chu|noi dung|mo ta|nhan xet|binh luan|message|note|comment|description|bio|review|feedback)/.test(hint)) {
    return 'note';
  }
  if (type === 'search' || /(tim kiem|search|keyword|tu khoa)/.test(hint)) {
    return 'search';
  }
  if (type === 'number') return 'number';
  if (tag === 'textarea') return 'note';

  return 'text';
}

function clampNumberConstraint(baseValue, constraints = {}) {
  const hasMin = constraints.min !== undefined && constraints.min !== '' && !Number.isNaN(Number(constraints.min));
  const hasMax = constraints.max !== undefined && constraints.max !== '' && !Number.isNaN(Number(constraints.max));
  const hasStep = constraints.step !== undefined && constraints.step !== '' && constraints.step !== 'any' && Number(constraints.step) > 0;

  const min = hasMin ? Number(constraints.min) : null;
  const max = hasMax ? Number(constraints.max) : null;
  const step = hasStep ? Number(constraints.step) : null;

  let val = baseValue;
  if (min !== null && val < min) val = min;
  if (max !== null && val > max) val = max;
  if (min !== null && max !== null && min <= max) {
    if (val < min || val > max) {
      val = Math.round((min + max) / 2);
    }
  }
  if (step !== null) {
    const origin = min !== null ? min : 0;
    val = origin + Math.round((val - origin) / step) * step;
    if (max !== null && val > max) val = max;
    if (min !== null && val < min) val = min;
  }
  return String(Number(val.toFixed(4)));
}

function clampDateConstraint(baseIso, constraints = {}) {
  const minIso = typeof constraints.min === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(constraints.min)
    ? constraints.min
    : null;
  const maxIso = typeof constraints.max === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(constraints.max)
    ? constraints.max
    : null;

  if (minIso && baseIso < minIso) return minIso;
  if (maxIso && baseIso > maxIso) return maxIso;
  return baseIso;
}

export function generateFieldValue(kind, profile, constraints = {}, rng = Math.random) {
  const p = profile || generatePersonProfile('vi', rng);
  let val = '';

  switch (kind) {
    case 'fullName':
      val = p.fullName;
      break;
    case 'firstName':
      val = p.firstName;
      break;
    case 'lastName':
      val = p.lastName;
      break;
    case 'email':
      val = p.email;
      break;
    case 'username':
      val = p.username;
      break;
    case 'phone':
      val = p.phone;
      break;
    case 'password':
    case 'confirmPassword':
      val = p.password;
      break;
    case 'cccd':
      val = p.cccd;
      break;
    case 'taxId':
      val = p.taxId;
      break;
    case 'otp':
      val = randDigits(6, rng);
      break;
    case 'address':
      val = p.address;
      break;
    case 'city':
      val = p.city;
      break;
    case 'district':
      val = p.district;
      break;
    case 'ward':
      val = p.ward;
      break;
    case 'postalCode':
      val = p.postalCode;
      break;
    case 'company':
      val = p.company;
      break;
    case 'jobTitle':
      val = p.jobTitle;
      break;
    case 'url':
      val = p.url;
      break;
    case 'birthDate':
      val = clampDateConstraint(p.birthDate, constraints);
      break;
    case 'date': {
      const todayIso = '2026-06-15';
      val = clampDateConstraint(todayIso, constraints);
      break;
    }
    case 'month':
      val = '2026-06';
      break;
    case 'time':
      val = '09:30';
      break;
    case 'datetime-local':
      val = '2026-06-15T09:30';
      break;
    case 'color':
      val = '#2563eb';
      break;
    case 'amount':
      val = clampNumberConstraint(p.locale === 'vi' ? 250000 : 149, constraints);
      break;
    case 'quantity':
      val = clampNumberConstraint(2, constraints);
      break;
    case 'age':
      val = clampNumberConstraint(28, constraints);
      break;
    case 'number':
    case 'range':
      val = clampNumberConstraint(10, constraints);
      break;
    case 'code':
      val = 'DEMO2026';
      break;
    case 'title':
      val = p.title;
      break;
    case 'note':
      val = p.note;
      break;
    case 'search':
      val = p.locale === 'vi' ? 'sản phẩm nổi bật' : 'featured product';
      break;
    default:
      val = p.locale === 'vi' ? p.fullName : p.fullName;
      break;
  }

  if (constraints.maxLength && Number(constraints.maxLength) > 0 && val.length > Number(constraints.maxLength)) {
    val = val.slice(0, Number(constraints.maxLength));
  }
  return val;
}
