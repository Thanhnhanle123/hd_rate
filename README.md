# HD Rate Pro — Backend

## Cấu trúc dự án backend

- `src/server.js`: composition root, khởi tạo Express, cấu hình middleware và nối các lớp.
- `src/routes/`: URL, middleware và ánh xạ tới controller; không chứa SQL hay quy tắc nghiệp vụ.
- `src/controllers/`: chuyển HTTP request/response sang lời gọi service.
- `src/services/`: xác thực nghiệp vụ, phối hợp model và các dịch vụ dùng chung; gồm cả phép tính finance/bonus.
- `src/models/`: truy vấn/persistence; nhận database functions qua dependency injection.
- `src/config/`: biến môi trường đã chuẩn hóa, constants nghiệp vụ, validation và lưu cấu hình.
- `src/infrastructure/`: kết nối và adapter database.
- `src/lib/`: helper dùng chung cho kiểm tra dữ liệu, lỗi HTTP, thời gian và bảo mật.
- `scripts/`: các lệnh quản trị, migrate và import cấu hình.
- `tests/`: kiểm thử theo module.
- `database/`: schema và migration SQL.

Khách hàng và thông báo đã dùng đủ route/controller/service/model; finance tách route/controller/service vì phần tính toán là logic thuần, không cần model riêng. Một số endpoint quản trị, tài khoản, thưởng và báo giá vẫn đang được chuyển dần khỏi `server.js`.

Khi thêm endpoint, đặt route trong router của miền phù hợp, chuyển xử lý HTTP sang controller, quy tắc nghiệp vụ sang service và SQL sang model. Inject dependencies từ `server.js`; giữ nguyên prefix API và middleware xác thực hiện tại.

## Kiểm tra

    npm test
