# Thu Chi Gia Đình — bản tặng cộng đồng

![Thu Chi Gia Đình](public/og-thu-chi-gia-dinh.jpg)

**Tặng bởi Học AI cùng Hannah.** Dùng thử miễn phí:
https://thu-chi-gia-dinh-cong-dong.vercel.app/

Bản nhân bản từ app Gia đình nhỏ, mở đăng ký miễn phí cho mọi gia đình:
tạo tài khoản là có ngôi nhà thu chi riêng (ví chung, ví riêng, tiết kiệm,
trả nợ, tổng quan). Có mã mời của người thân thì tham gia nhà của họ,
chủ nhà xác nhận vai trò. Dữ liệu từng nhà tách biệt; app không có chức
năng quản trị xem giao dịch của từng gia đình. Người dùng tự xóa được
tài khoản và dữ liệu. Ghi sổ thu chi, không chuyển tiền thật.

## Công nghệ
Next.js + Postgres (pg), mật khẩu băm scrypt, cookie phiên ký HMAC.
Biến môi trường: DATABASE_URL, SESSION_SECRET. Chạy: npm install,
npm run db:init, npm run dev. Deploy: Vercel Hobby + Neon/Supabase Free.
