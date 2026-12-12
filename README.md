# Hệ Thống Học Tiếng Anh Global Success — Trường THPT Hàm Rồng (Khối 10 · 11 · 12)

Cổng học liệu và luyện tập trực tuyến 6 kỹ năng (Từ vựng IPA & phát âm US/UK/chậm, Ngữ pháp, Nghe tích hợp MP3 chuẩn, Đọc hiểu, Viết có đếm từ & bài mẫu, Nói có đồng hồ & ghi âm tự luyện) dành cho học sinh và giáo viên Tổ Tiếng Anh — Trường THPT Hàm Rồng (Thanh Hóa).

## Cấu trúc dự án

```text
ham-rong-english-hub/
├── index.html
├── vercel.json
├── assets/
│   ├── css/styles.css
│   └── js/
│       ├── registry.js       # Nạp danh mục Khối 10·11·12 & JSON từng Unit
│       ├── speech-engine.js  # Phát âm US / UK / Chậm (0.72x) + fallback từ điển
│       ├── progress.js       # Tài khoản Học sinh/Giáo viên & lưu tiến độ localStorage
│       └── app.js            # Điều phối giao diện 6 kỹ năng, audio player, 3D tilt, GSAP
├── data/
│   ├── grades.json           # Chỉ mục tổng thể các khối lớp
│   ├── grade10/              # Sẵn sàng nạp Tiếng Anh 10
│   ├── grade11/              # Unit 04 -> Unit 10 (đầy đủ 6 kỹ năng)
│   └── grade12/              # Sẵn sàng nạp Tiếng Anh 12
├── audio/
│   └── grade11/              # 7 file nghe MP3 hoàn chỉnh (Unit 4 -> Unit 10)
└── scripts/
    └── import_docx.py        # Công cụ 1 lệnh nạp thêm Unit mới cho Khối 10, 11, 12
```

## Chạy thử cục bộ

```powershell
cd ham-rong-english-hub
python -m http.server 8080
```
Mở trình duyệt tại `http://localhost:8080`.

## Nạp thêm Unit mới (Khối 10, Unit 1–3 Khối 11, Khối 12)

Chỉ cần 1 câu lệnh Python (tự động cập nhật `data/grades.json`):

```powershell
python scripts/import_docx.py --docx "duong_dan\Unit_1.docx" --grade 10 --unit 1 --audio "audio/grade10/Unit_1_Listening.mp3"
```

## Chế độ Giáo viên (nội bộ Tổ Tiếng Anh)

- Trong popup **Đăng nhập → Giáo viên**, mã truy cập nội bộ mặc định là `GVHR2026` (có thể đổi trong `assets/js/progress.js`).
- Khi bật chế độ Giáo viên, thầy cô có thể mở nhanh toàn bộ đáp án, Tapescript và bài mẫu ngay trong giờ giảng mà không cần làm từng câu.
