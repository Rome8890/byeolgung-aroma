// Vercel Serverless Function: 유료 타로 카드 열람 유무 및 환불 판정 증빙 API
// POST /api/reading-log
// Body: { event: 'PAID_UNOPENED' | 'OPENED', orderId, paymentKey, amount, consentAgreed, openedAt, openedCards, userAgent }

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).json({ message: 'Method Not Allowed' });

  try {
    const {
      event,
      orderId,
      paymentKey = '',
      amount = 9900,
      consentAgreed = false,
      openedAt = null,
      openedCards = [],
      userAgent = ''
    } = req.body || {};

    if (!orderId || !event) {
      return res.status(400).json({ message: 'orderId와 event는 필수입니다.' });
    }

    const serverRecordedAt = new Date().toISOString();
    const kstTime = new Date().toLocaleString('ko-KR', { timeZone: 'Asia/Seoul' });
    const clientIp = (req.headers['x-forwarded-for'] || req.socket?.remoteAddress || 'unknown')
      .toString()
      .split(',')[0]
      .trim();

    const isOpened = event === 'OPENED' && Boolean(consentAgreed);
    const refundEligibility = isOpened
      ? 'NON_REFUNDABLE_CONTENT_OPENED' // 전자상거래법 제17조 제2항 제5호 (콘텐츠 제공 개시)
      : 'REFUNDABLE_BEFORE_OPEN';       // 열람 전 100% 전액 환불 가능

    const auditRecord = {
      orderId: String(orderId).slice(0, 80),
      paymentKeyMasked: paymentKey ? String(paymentKey).slice(0, 14) + '***' : 'PREVIEW_OR_NONE',
      amount: Number(amount) || 9900,
      event,
      consentAgreed: Boolean(consentAgreed),
      openedAt: isOpened ? (openedAt || serverRecordedAt) : null,
      openedCards: Array.isArray(openedCards) ? openedCards.slice(0, 3) : [],
      refundEligibility,
      serverRecordedAt,
      kstTime,
      clientIp,
      userAgent: String(userAgent).slice(0, 180)
    };

    // Vercel 서버 로그에 구조화된 JSON 영구 기록
    console.log('[SIA_READING_AUDIT]', JSON.stringify(auditRecord));

    // 1) (선택) 텔레그램 영구 증빙 알림 전송 (설정 시 카드 열람 즉시 대표님/누나 폰에 타임스탬프 영구 보관)
    const tgBotToken = process.env.TELEGRAM_BOT_TOKEN;
    const tgChatId = process.env.TELEGRAM_CHAT_ID;
    if (tgBotToken && tgChatId) {
      try {
        const title = isOpened
          ? '✅ [카드 열람 증빙 확정 · 환불 제한 근거]'
          : '⏳ [결제 완료 · 아직 미열람(환불 가능)]';
        const text =
          `${title}\n\n` +
          `• 주문번호: ${auditRecord.orderId}\n` +
          `• 결제금액: ${auditRecord.amount.toLocaleString()}원\n` +
          `• 열람동의: ${auditRecord.consentAgreed ? '동의함(전자상거래법 제17조 안내)' : '미동의'}\n` +
          `• 열람상태: ${isOpened ? '열람 완료 (콘텐츠 제공 개시)' : '미열람 (전액 환불 가능)'}\n` +
          `• 공개카드: ${auditRecord.openedCards.length ? auditRecord.openedCards.join(', ') : '미공개'}\n` +
          `• 기록시각: ${kstTime}\n` +
          `• 접속IP: ${clientIp}`;

        await fetch(`https://api.telegram.org/bot${tgBotToken}/sendMessage`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ chat_id: tgChatId, text })
        });
      } catch (tgErr) {
        console.error('Telegram audit log error:', tgErr);
      }
    }

    // 2) (선택) 외부 웹훅(구글 스프레드시트 Apps Script / Supabase 등) 연동 시 자동 적재
    if (process.env.AUDIT_WEBHOOK_URL) {
      try {
        await fetch(process.env.AUDIT_WEBHOOK_URL, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(auditRecord)
        });
      } catch (whErr) {
        console.error('Audit webhook error:', whErr);
      }
    }

    return res.status(200).json({ ok: true, audit: auditRecord });
  } catch (error) {
    console.error('Reading audit log error:', error);
    return res.status(500).json({ message: '열람 증빙 기록 중 오류가 발생했습니다.' });
  }
}
