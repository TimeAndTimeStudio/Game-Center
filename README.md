# Game Center

เว็บให้ผู้ใช้ login แล้วอัพโหลดเกม (zip หรือทั้งโฟลเดอร์) -> backend push เข้า repo กลางบน GitHub ที่ `games/<slug>/` -> เล่นผ่าน GitHub Pages
บัญชีผู้ใช้อยู่ใน env (`USERS`) จึงไม่ต้องมี DB · ข้อมูลเจ้าของเกมอยู่ใน `registry.json` ใน repo กลาง

## 1) เตรียม GitHub (ครั้งเดียว)

1. สร้าง repo กลาง (public) เช่น `game-center-games` **พร้อมไฟล์เริ่มต้นอย่างน้อย 1 commit** (ติ๊ก "Add a README") - repo ว่างใช้ Git Data API ไม่ได้
2. Settings -> Pages -> Deploy from a branch -> `main` / `/ (root)`
3. สร้าง **fine-grained personal access token**: เลือกเฉพาะ repo นี้, Permissions -> **Contents: Read and write** (ตั้งวันหมดอายุ)

## 2) รันในเครื่อง

```bash
npm install
cp .env.example .env      # แล้วแก้ค่า
npm run dev               # http://localhost:3000
```

ลองโดยไม่แตะ GitHub จริง: เปิด `npm run fake-github` (พอร์ต 4010) แล้วใส่ `GITHUB_API=http://localhost:4010` ใน `.env`
(ค่า `GITHUB_TOKEN/OWNER/REPO` ใส่อะไรก็ได้)

## 3) Deploy บน Render

1. push โปรเจกต์นี้ขึ้น GitHub (repo อีกอัน - ไม่ใช่ repo กลางเก็บเกม) แล้ว New -> Blueprint ชี้ไปที่ `render.yaml`
   หรือ New Web Service เอง: Build `npm install`, Start `npm start`, Health check `/healthz`
2. ตั้ง Environment: `USERS`, `GITHUB_TOKEN`, `GITHUB_OWNER`, `GITHUB_REPO` (และ `ADMINS` ถ้าต้องการ) - `SESSION_SECRET` ให้ Render สุ่มให้
3. เปิดเว็บ -> login -> อัพโหลดเกม

## Env

| ตัวแปร | ความหมาย |
|---|---|
| `USERS` | `alice:pass1,bob:pass2` (รหัสผ่านห้ามมี `,`; มี `:` ได้) |
| `ADMINS` | ชื่อผู้ดูแล (คั่น `,`) ดูรายละเอียดในหัวข้อ "ADMINS" ด้านล่าง |
| `SESSION_SECRET` | ความลับสำหรับเซ็น cookie (เปลี่ยน = ทุกคน logout) |
| `GITHUB_TOKEN` / `OWNER` / `REPO` / `BRANCH` | ปลายทาง push |
| `MAX_ZIP_MB` `MAX_FILE_MB` `MAX_TOTAL_MB` `MAX_FILES` | ลิมิตอัพโหลด (50 / 25 / 80 / 500) |
| `MAX_SHOTS` `MAX_SHOT_MB` | จำนวนสกรีนช็อตต่อเกม / ขนาดต่อรูป (6 / 5) |
| `PAGES_BASE` | ระบุ base URL ของ Pages เอง (ไม่บังคับ) |

## สิ่งที่ทำไว้แล้ว

- Login จาก env (เทียบด้วย `timingSafeEqual`), cookie-session, rate limit 10 ครั้ง/15 นาที, ตรวจ Origin กัน CSRF, helmet + CSP
- อัพโหลด zip (แตกทีละไฟล์) หรือทั้งโฟลเดอร์ - กัน Zip Slip/dotfile, จำกัดนามสกุล/ขนาด/จำนวนไฟล์, ต้องมี `index.html` (ถ้า zip มาทั้งโฟลเดอร์จะถอดโฟลเดอร์นอกสุดให้เอง)
- push เป็น **commit เดียว** (blob -> tree -> commit -> ref) พร้อมแก้ `registry.json`; มีคิวทีละงานและ retry เมื่อ ref ชน; ไฟล์ที่ไม่เปลี่ยนจะไม่อัพซ้ำ
- API ครบตามแผน: login/logout/me, games, my/games, POST/PUT/DELETE (เจ้าของหรือ admin)
- หน้าเว็บ: ต้อง login ก่อนเห็นหน้าใดๆ (ไม่มีหน้ารวมเกมสาธารณะ), หน้า "เกมของฉัน" (เล่นใน `<iframe sandbox>`, อัปเดตไฟล์/เปลี่ยนชื่อ/ลบ), ฟอร์มอัพโหลด, ธีมส้ม-ดำ

## รายละเอียดเกม + สกรีนช็อต

- ฟอร์มอัพโหลด/แก้ไขมี **โลโก้เกม** (1 รูป เก็บที่ `logos/<slug>/`) **พื้นหลังหน้ารายละเอียด** (1 รูป เก็บที่ `banners/<slug>/` แนะนำ 1920×720 px; โลโก้แนะนำ 512×512 px) และช่อง **รายละเอียดเกม** (≤1,000 ตัวอักษร) และ **สกรีนช็อต** (PNG/JPG/WEBP, ≤6 รูป, รูปละ ≤5 MB) ทั้งสองอย่างไม่บังคับ
- ตรวจชนิดรูปจากเนื้อไฟล์จริง (magic bytes) ไม่รับ SVG; ชื่อไฟล์ตั้งจาก hash ของเนื้อหา
- รูปเก็บที่ `shots/<slug>/` ใน repo กลาง (แยกจาก `games/<slug>/` เพื่อไม่ถูกลบเมื่ออัปเดตไฟล์เกม) และบันทึก `description`, `shots` ไว้ใน `registry.json`
- แก้ไขเกม: เพิ่ม/ลบรูปได้ (`removeShots` = JSON array ของ path) ลบเกมแล้วรูปถูกลบด้วย
- repo กลางมี `index.html` หน้ารวมเกม (อ่านจาก `registry.json`) เปิดผ่าน GitHub Pages ได้เลย

## ADMINS

`ADMINS` คือรายชื่อ **ผู้ดูแลระบบ** ตั้งใน env เช่น `ADMINS=alice` หรือ `ADMINS=alice,bob`

- ชื่อที่ใส่ต้องตรงกับชื่อใน `USERS` (ใส่ชื่อที่ไม่มีใน `USERS` ไม่มีผลอะไร) และไม่ต้องใส่รหัสผ่านซ้ำ
- ผู้ใช้ทั่วไปแก้/ลบได้เฉพาะเกมของตัวเอง ส่วน admin **อัปเดต เปลี่ยนชื่อ และลบเกมของทุกคนได้**
- admin เห็นเกมของทุกคนในแท็บ "จัดการเกมทั้งหมด" (ผู้ใช้ทั่วไปเห็นแค่ "เกมของฉัน")
- admin ไม่ได้เป็นเจ้าของเกมที่แก้ เจ้าของใน `registry.json` ยังเป็นคนเดิม และอัพโหลดเกมใหม่ก็ยังเป็นเจ้าของเหมือนผู้ใช้ปกติ
- ใช้เมื่อต้องลบเกมไม่เหมาะสมหรือเกมของคนที่ออกไปแล้ว
- ปล่อยว่างได้ (= ไม่มี admin) การเพิ่ม/ลบ admin ต้องแก้ env บน Render แล้วระบบ deploy ใหม่

## หมายเหตุ

- iframe เล่นเกมเป็น sandbox แบบไม่มี `allow-same-origin` (ปลอดภัยกว่า) เกมที่ใช้ localStorage จะ error - ผู้เล่นติ๊ก "โหมดเข้ากันได้" ในหน้าเล่นเพื่อเปิดได้
- หลัง push GitHub Pages ใช้เวลา ~1 นาทีกว่าจะอัปเดต
- ยังไม่ได้ทำ (เฟส 3–4 ที่เหลือ): ภาพปก/หมวดหมู่, หน้ารายงาน, ยอดเล่น, ย้ายไฟล์หนักไป R2
- ตัวเลขข้อจำกัดของ GitHub/Render ควรเช็กจากเอกสารล่าสุดก่อนใช้จริง
