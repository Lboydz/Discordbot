# Autoresponder Bot
Bot Discord chỉ làm đúng một việc: tự động trả lời khi message khớp trigger.
Được tách ra từ phần autoresponder của bot Moderator của HoangLong — không có moderation,
không có database.

## Tính năng

- Tự trả lời theo `autoresponders.json` (hoặc file `.js` chỉ đọc): text, ảnh
  local trong `assets/autoresponder/`, hoặc cả hai.
- Quản lý ngay trong Discord bằng slash command `/autoresponder`, không cần
  restart bot:
  - `/autoresponder add trigger:hi response:chào match:exact`
  - `/autoresponder add trigger:stk image:<đính kèm ảnh> response:Số tài khoản của mình đây`
  - `/autoresponder edit trigger:hi response:xin chào`
  - `/autoresponder edit trigger:stk remove_image:true`
  - `/autoresponder remove trigger:hi`
  - `/autoresponder list`
  - `/autoresponder reload`
- Match modes: `exact` (mặc định), `contains`, `startsWith`, `wholeWord`,
  `regex`. Mặc định không phân biệt hoa thường (`ignoreCase`).
- Response có thể là mảng (bot chọn ngẫu nhiên), dùng được `{user}`,
  `{username}`, `{displayName}`, `{server}`, `{channel}`. Bot không ping
  mention khi trả lời.
- `cooldownSeconds`: giới hạn tần suất trả lời cho cùng một trigger trong một
  channel. `reply: false` sẽ gửi message thường thay vì reply.
- Tự reload khi sửa tay file `autoresponders.json` (trong ~1 giây).
- Ảnh hợp lệ: PNG, JPG, GIF, WEBP; tối đa 8 MB.

## Tự setup (làm theo thứ tự)

### 1. Tạo bot trên Discord

1. Vào Discord Developer Portal → New Application → đặt tên tuỳ ý.
2. Qua tab **Bot** → Reset Token → copy token (chỉ hiện một lần).
3. Ở tab **Bot**, bật **Message Content Intent**.
   Thiếu intent này bot sẽ không đọc được nội dung message và không trả lời được.
4. Qua **OAuth2 → URL Generator**, chọn scope `bot` và `applications.commands`,
   quyền tối thiểu: View Channels, Send Messages, Read Message History.
   Mở URL đó để mời bot vào server của bạn.

### 2. Điền token

Sao chép `.env.example` thành `.env` rồi dán token của bạn vào:

```env
DISCORD_TOKEN=token bot
```

File `.env` đã có trong `.gitignore` — đừng gửi/commit nó cho ai.

### 3. Sửa config.json (nếu cần)

```json
{
  "guildId": "",
  "allowedUserIds": [],
  "allowedRoleIds": [],
  "autoresponder": {
    "enabled": true,
    "file": "autoresponders.json",
    "cooldownSeconds": 5,
    "reply": true
  }
}
```

- `guildId`: để trống = bot chạy ở mọi server bot có mặt, slash command đăng
  ký global (có thể mất tới 1 giờ mới hiện). Điền ID server = bot chỉ trả lời
  trong server đó và slash command hiện gần như ngay.
- Ai được dùng `/autoresponder`: nếu `allowedUserIds` và `allowedRoleIds`
  đều trống thì chỉ người có quyền **Manage Server** dùng được. Điền user ID
  của chính mình vào `allowedUserIds` (bật Developer Mode trong Discord để
  copy ID) thì chỉ những người trong danh sách dùng được.

### 4. Thêm câu trả lời

Sửa tay `autoresponders.json`, hoặc chạy bot rồi dùng `/autoresponder add`:

```json
{
  "entries": [
    { "trigger": "hi", "response": "chào", "match": "exact", "ignoreCase": true },
    { "trigger": "hello", "response": ["chào bạn", "xin chào"], "match": "contains" },
    { "trigger": "^ping$", "response": "pong", "match": "regex" }
  ]
}
```

Entry có thể chỉ có text, chỉ có ảnh (`image`), hoặc cả hai. `image` là đường
dẫn tương đối bắt đầu bằng `assets/autoresponder/`.

### 5. Cài đặt và chạy

Yêu cầu: Node.js 18 trở lên.

```bash
npm install
npm run check
npm start
```

Bot tự đăng ký slash command `/autoresponder` mỗi lần khởi động. Nếu muốn
đăng ký tay: `npm run deploy`.

Windows: double-click `start.bat`.

## Cấu trúc thư mục

```text
AutoresponderBot/
  index.js                    điểm vào: login, lắng nghe message/interaction
  config.json                 cài đặt của bạn (guild, người được quản lý, cooldown...)
  autoresponders.json         danh sách trigger -> response
  .env                        token (bạn tự tạo từ .env.example, không chia sẻ)
  assets/autoresponder/       ảnh cho autoresponder
  src/
    autoresponder.js          lõi matching + gửi trả lời
    config.js                 đọc/validate config.json
    commands/autoresponder.js slash command /autoresponder
    utils/autoresponderAssets.js lưu/đọc/xoá ảnh đính kèm
    utils/respond.js          helper trả lời interaction
  scripts/
    deploy-commands.js        đăng ký slash command thủ công
    check-syntax.js           kiểm tra cú pháp toàn bộ file .js
```
