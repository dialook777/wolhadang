/* ============================================================
 * 월하당(月下堂) — Gumroad 1회용 라이선스 키 검증 API
 * Vercel Serverless Function: POST /api/verify-license
 *
 * 요청(JSON): { productKey: 'love' | 'year2027' | 'match', licenseKey: 'GUARD-...' }
 * 응답(JSON):
 *   { ok: true, uses: 1 }                                  → 열람 허용
 *   { ok: false, not_configured: true, error: '...' }      → Gumroad 상품 ID 미설정 (사이트는 정상 동작)
 *   { ok: false, error: '...' }                            → 잘못된 키 · 환불 · 사용 횟수 초과 등
 *
 * 환경변수(Vercel Project Settings → Environment Variables):
 *   GUMROAD_PRODUCT_LOVE  = 연애·재회 리포트 Gumroad product_id
 *   GUMROAD_PRODUCT_2027  = 2027 신년운세 리포트 Gumroad product_id
 *   GUMROAD_PRODUCT_MATCH = 궁합 리포트 Gumroad product_id
 * ============================================================ */

const GUMROAD_VERIFY_URL = 'https://api.gumroad.com/v2/licenses/verify';

// productKey → Gumroad product_id 환경변수 이름
const ENV_BY_PRODUCT = {
  love: 'GUMROAD_PRODUCT_LOVE',
  year2027: 'GUMROAD_PRODUCT_2027',
  match: 'GUMROAD_PRODUCT_MATCH'
};

// 환경변수가 아직 없을 때 쓰는 기본값 (나중에 product_id를 여기에 채워 넣어도 돼요)
const FALLBACK_PRODUCT_IDS = {
  love: 'aM9VoX6yeZk54T87-DSmTQ==',
  year2027: '5JNHVsQS8H--XtBiwZRZRw==',
  match: 'GTGLqxs_ROZxL2OHph5jkQ=='
};

// 한 키로 허용할 최대 검증(사용) 횟수 — 휴대폰 + 새로고침 정도까지 여유를 둬요
const MAX_USES = 2;

function send(res, status, payload) {
  if (typeof res.status === 'function' && typeof res.json === 'function') {
    return res.status(status).json(payload);
  }
  // 최소한의 res 구현(테스트 등)을 위한 대체 경로
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  return res.end(JSON.stringify(payload));
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');

  if (!req || String(req.method || '').toUpperCase() !== 'POST') {
    res.setHeader('Allow', 'POST');
    return send(res, 405, { ok: false, error: 'POST 요청만 지원해요.' });
  }

  let body = req.body;
  if (typeof body === 'string') {
    try { body = JSON.parse(body); } catch (e) { body = null; }
  }
  if (!body || typeof body !== 'object') body = {};

  const productKey = String(body.productKey || '').trim();
  const licenseKey = String(body.licenseKey || '').trim();

  if (!Object.prototype.hasOwnProperty.call(ENV_BY_PRODUCT, productKey)) {
    return send(res, 400, { ok: false, error: '알 수 없는 상품이에요.' });
  }
  if (!licenseKey) {
    return send(res, 400, { ok: false, error: '라이선스 키를 입력해 주세요.' });
  }

  const productId = String(process.env[ENV_BY_PRODUCT[productKey]] || FALLBACK_PRODUCT_IDS[productKey] || '').trim();
  if (!productId) {
    // 아직 Gumroad 상품이 연결되지 않았을 때: 사이트가 깨지지 않게 깔끔하게 안내
    return send(res, 200, {
      ok: false,
      not_configured: true,
      error: 'Gumroad 상품 연결 대기 중이에요.'
    });
  }

  try {
    const form = new URLSearchParams();
    form.set('product_id', productId);
    form.set('license_key', licenseKey);
    form.set('increment_uses_count', 'true');

    const gRes = await fetch(GUMROAD_VERIFY_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'Accept': 'application/json'
      },
      body: form.toString()
    });

    let data = null;
    try { data = await gRes.json(); } catch (e) { data = null; }

    const purchase = data && data.purchase ? data.purchase : null;
    const uses = data && data.uses !== undefined && data.uses !== null ? Number(data.uses) : NaN;

    const valid = !!(
      data &&
      data.success === true &&
      purchase &&
      !purchase.refunded &&
      !purchase.chargebacked &&
      Number.isFinite(uses) &&
      uses <= MAX_USES
    );

    if (valid) {
      return send(res, 200, { ok: true, uses: uses });
    }

    // 실패 사유를 사용자에게 알기 쉽게 나눠요
    let error = '라이선스 키가 맞지 않아요. 다시 확인해 주세요.';
    if (data && data.success === true) {
      if (purchase && purchase.refunded) {
        error = '환불된 주문의 라이선스 키예요.';
      } else if (purchase && purchase.chargebacked) {
        error = '취소(차지백) 처리된 주문의 라이선스 키예요.';
      } else if (Number.isFinite(uses) && uses > MAX_USES) {
        error = '이미 사용 횟수를 초과한 라이선스 키예요.';
      }
    }
    return send(res, 200, { ok: false, error: error });
  } catch (err) {
    return send(res, 502, {
      ok: false,
      error: '지금 라이선스를 확인할 수 없어요. 잠시 후 다시 시도해 주세요.'
    });
  }
}
