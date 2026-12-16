# Drift Party

เกมแข่งรถ kart ปาร์ตี้ (โฟลเดอร์ `game-3`)

เกมแข่งรถ 3 มิติบนเว็บที่เชื่อมกับ NAKA Lite แล้ว หน้าแรก `/` คือหน้าแข่ง ใช้ได้ 2 แบบ:
- **ซ้อม** (URL ไม่มี `?session`): เลือกรถที่ garage แล้วแข่งกับบอท ทุกอย่างคำนวณในเบราว์เซอร์ ใช้ได้เฉพาะในเครื่อง (localhost หรือ IP วงแลน) ถ้า deploy แล้วเปิดลิงก์ตรงจะเห็นแค่ข้อความให้เข้าผ่าน NAKA Lite
- **เสียง**: สร้างในเบราว์เซอร์ด้วย Web Audio (`client/race/audio.ts`) ยกเว้นเสียงไนตรัส `client/assets/sound/nitro.mp3` (Pixabay, freesound_community "nitro activation" 48077, ใช้ฟรี ไม่ต้องให้เครดิต) ปุ่ม M หรือปุ่มลำโพงปิดเสียง
- **บน NAKA Lite** (URL มี `?session`): server คำนวณการแข่งให้ทุกคนใน session ไม่มีบอท แข่งกันเฉพาะผู้เล่น คนละคัน
  1 แมตช์แข่ง 2 สนามต่อกัน (สนามละ 3 รอบ) ระหว่างสนามหน้าเว็บโหลดตัวเองใหม่แล้วกลับเข้าที่นั่งเดิม จบสนามที่ 2 ค่อยส่ง `ended` และผลครั้งเดียว เวลารวมน้อยสุดชนะ

## รัน

```sh
npm install
npm run dev        # server (2567) + Vite (5173)
npm test
npm run typecheck
npm run build
```

- ซ้อม: http://localhost:5173/ (ใส่ `?track=snow` เพื่อเปิดอีกสนาม)
- ลองแข่งออนไลน์ในเครื่อง (ไม่ต้องตั้ง `PLATFORM`): เปิด http://localhost:5173/?session=test ได้ 1–4 แท็บ
  - ทุกคนที่เข้ามาเลือกรถแล้วกด Ready หรือให้แท็บแรก (หัวหน้าห้อง) กด Start now
  - ที่นั่งที่ไม่มีคนเข้า รถจะจอดอยู่ที่กริด

## โครง

| ที่ | ทำอะไร |
|---|---|
| `shared/kart.ts`, `shared/track.ts` | physics ของรถและสนาม (pure function) ใช้ทั้ง server และ client |
| `shared/race.ts` | การแข่งหนึ่งรอบที่ server รัน: สร้างกริด, step, ผลอันดับ, การแพ็กข้อมูลส่งทางเน็ต |
| `shared/protocol.ts` | type ของข้อความ WebSocket |
| `server/index.ts` | เสิร์ฟ `dist/` และ `/ws`<br>สร้างห้องตาม session ลำดับ waiting → countdown → racing → ended (2 สนามต่อแมตช์)<br>เรียก `identify` และเรียก `reportResult` ครั้งเดียว |
| `client/index.html`, `client/race/main.ts` | หน้าแข่ง ใช้ทั้งโหมดซ้อมและโหมดออนไลน์ |
| `client/race/net.ts` | การเชื่อมต่อออนไลน์: ส่งปุ่มที่กด, ต่อใหม่เมื่อหลุด, ลำดับจบเกมของ platform |
| `client/end-flow.ts` | กติกาหลังจบเกมบน platform:<br>ส่ง `ended` ครั้งเดียว<br>หน้าสรุปผลค้างไว้และไม่มีอะไรทับ<br>ปุ่ม Back ส่ง `leave` |
| `docs/game-kit/` | kit ของ NAKA Lite (ฝั่ง server และ client) |
| `docs/game-integration-guide.md` | คู่มือเชื่อมกับ NAKA Lite |

## Flow บน NAKA Lite

1. host กด Start ใน lobby แล้ว platform เปิด `<launchUrl>?session=<id>#token=<jwt>` ใน iframe
2. client ลบ `#token` ออกจาก URL, ส่ง `ready` แล้วต่อ `/ws` ด้วย token
   - ในเกมไม่มีปุ่ม Start
   - หน้าจอแสดง "Waiting for players x/y"
3. server เรียก `identify` กับ token แล้วจัดที่นั่งตาม roster จากนั้นทุกคนเข้าหน้า garage ของปาร์ตี้
   - เลือกรถกับตัวละคร แล้วกด Ready
   - พอทุกคนใน roster เข้ามาครบและกด Ready แล้ว เกมนับถอยหลัง 3 วินาทีก่อนเข้าแข่ง (ถ้ามีคนเปลี่ยนรถหรือออก การนับจะยกเลิก)
   - หัวหน้าห้องกด **Start now** เพื่อเริ่มทันทีได้ หัวหน้าห้องคือคนแรกใน roster ที่ยังเชื่อมต่ออยู่ เพราะ NAKA ไม่ได้ส่งมาว่าใครเป็นหัวหน้าปาร์ตี้
   - คนที่ยังไม่ได้เลือกจะได้รถและตัวละครแบบสุ่ม
   - ถ้าไม่มีใครเริ่ม เกมจะเริ่มเองหลังคนแรกเข้า 90 วินาที
   - คนที่ไม่มา รถจะจอดอยู่ที่กริดและไม่ชนใคร
4. ระหว่างแข่ง client ส่งปุ่มที่กดทุก step ส่วน server คำนวณการแข่งและส่งสถานะกลับ 20 ครั้งต่อวินาที
5. การแข่งจบเมื่อเกิดอย่างใดอย่างหนึ่ง:
   - ทุกคนเข้าเส้นชัย
   - ครบ 30 วินาทีหลังคันแรกเข้าเส้นชัย
   - ครบ 6 นาที
6. ตอนจบ:
   - server เรียก `reportResult` ครั้งเดียว โดยจัดอันดับผู้เล่น และคนที่ไม่ถึงเส้นชัยได้คะแนน 0
   - client แสดงผลและส่ง `ended` ครั้งเดียว
7. หน้าสรุปผลค้างไว้จนผู้เล่นกด **Back to lobby** แล้ว client ส่ง `leave` ระหว่างแข่งบน platform จะไม่มีปุ่ม Pause, Restart หรือ Menu

## Deploy (Render)

`render.yaml` ตั้งค่าไว้แล้ว (Singapore, `PLATFORM=naka`) ให้ตั้ง `NAKA_SERVER_KEY` เองในหน้า Render ห้ามใส่ไว้ใน repo
