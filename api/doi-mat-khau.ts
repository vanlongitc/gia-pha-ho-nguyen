// Lệnh 024: POST /api/doi-mat-khau — Admin đổi mật khẩu Admin hoặc Thành viên
// ngay trong app. Bắt buộc gõ đúng mật khẩu Admin hiện tại.
//
// Thân yêu cầu (JSON): { target: 'admin' | 'member', currentAdminPassword, newPassword }
// Header: Authorization: Bearer <access token phiên Admin đang đăng nhập>
//
// Biến môi trường trên máy chủ triển khai (đã có sẵn cho nhắc giỗ):
//   SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY  (KHÔNG tiền tố VITE_, không lộ ra trình duyệt)
//   VITE_MEMBER_EMAIL (đã có từ lệnh 021) — chỉ cần khi có nhiều tài khoản role member.

import { doiMatKhau } from './_doiMatKhau.js';

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });
}

export async function POST(req: Request): Promise<Response> {
  if (process.env.VERCEL_ENV !== 'production') return json({ error: 'Chức năng chưa bật ở môi trường này.' }, 404);
  if (req.method !== 'POST') return json({ error: 'Chỉ nhận POST' }, 405);
  let body: any = {};
  try {
    body = await req.json();
  } catch {
    return json({ error: 'Dữ liệu gửi lên không đúng.' }, 400);
  }
  if (!process.env.SUPABASE_URL || process.env.SUPABASE_URL !== process.env.VITE_SUPABASE_URL)
    return json({ error: 'Cấu hình máy chủ không đồng nhất.' }, 503);
  const auth = req.headers.get('authorization') || '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
  try {
    const result = await doiMatKhau(
      {
        token,
        target: body?.target,
        currentAdminPassword: body?.currentAdminPassword,
        newPassword: body?.newPassword,
      },
      {
        supabaseUrl: process.env.SUPABASE_URL || '',
        requireRateLimit: true,
        publicKey: process.env.VITE_SUPABASE_ANON_KEY || '',
        serviceKey: process.env.SUPABASE_SERVICE_ROLE_KEY || '',
        memberEmail: process.env.VITE_MEMBER_EMAIL || '',
        member2Email: process.env.VITE_MEMBER_EMAIL_2 || '',
      },
    );
    return json(result.body, result.status);
  } catch {
    console.error('doi-mat-khau: lỗi không lường trước (không ghi chi tiết để tránh lộ dữ liệu)');
    return json({ error: 'Máy chủ gặp lỗi khi đổi mật khẩu. Thử lại sau.' }, 500);
  }
}
