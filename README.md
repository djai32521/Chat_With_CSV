# 📊 CSV와 대화하기 (Chat with CSV)

> **Google AI Studio · Gemini API**로 만든 무료 AI 데이터 분석가 웹앱
> CSV 파일을 올리고 한국어로 질문하면 Gemini가 답하고, 차트는 앱이 원본 데이터로 **정확히 계산**해 그립니다.

**🔗 바로 사용하기:** https://djai32521.github.io/Chat_With_CSV/
**🧪 샘플 데이터로 체험(API 키 불필요):** https://djai32521.github.io/Chat_With_CSV/?demo

![CSV와 대화하기 화면](docs/demo_ko.png)

## 주요 기능

| 기능 | 설명 |
|---|---|
| 🗂️ CSV 불러오기 | 쉼표·탭·세미콜론 자동 인식, 따옴표 처리, 엑셀 한글 CSV(CP949/EUC-KR) 자동 변환, 최대 5MB |
| 🔎 열 프로필 | 숫자·텍스트·날짜 타입 자동 추론, 평균·범위·고유값 요약, 미리보기 표 |
| 💬 자연어 질문 | "지점별 매출 순위는?" → Gemini가 답변 + 인사이트 + 차트 계산식(JSON)을 구조화 출력 |
| 📈 정확한 차트 | 막대·선·원(도넛)·산점도(추세선·상관계수). 숫자는 AI가 아니라 앱이 원본 전체 데이터로 집계 |
| 🧮 계산식 공개 | `SUM(매출) BY 지점 WHERE 분류 = 음료` 형태로 계산식과 결과 표를 함께 표시 |
| 🧠 AI 데이터 요약 | 데이터의 성격·눈여겨볼 점·추천 질문을 Gemini가 정리 |
| 🧪 키 없는 데모 | `?demo` — 가상의 카페 체인 '달빛커피' 매출 144행 + 추천 질문 6개를 키 없이 체험 |
| 🌐 한국어 / English | 기본 한국어, 상단 버튼으로 전환 (`?lang=en`) |
| 🔒 개인정보 | 서버 없음. API 키와 데이터는 브라우저 localStorage에만 저장 |

![산점도와 상관계수](docs/chat_scatter.png)

## 사용 방법

1. [Google AI Studio](https://aistudio.google.com/apikey)에서 **Get API key** → 무료 API 키를 발급합니다.
2. 앱 오른쪽 위 **API 키** 버튼을 눌러 키를 붙여넣고 저장합니다. (기본 모델: `gemini-2.5-flash`)
3. CSV 파일을 끌어다 놓거나 **CSV 선택**을 누릅니다.
4. 아래 입력창에 궁금한 것을 물어보거나 **추천 질문**을 누릅니다.
5. **요약 생성**을 누르면 데이터 전체에 대한 AI 요약과 추천 질문을 받을 수 있습니다.

## 핵심 아이디어 — "답은 AI가, 숫자는 코드가"

LLM에게 표 전체를 주고 "합계를 내 줘"라고 하면 계산을 틀릴 수 있습니다. 이 앱은 Gemini에게 **답변 문장과 함께 차트 계산식(JSON)** 을 구조화 출력으로 받고, 실제 집계는 브라우저에서 원본 데이터로 직접 계산합니다.

```js
const ANSWER_SCHEMA = {
  type: "OBJECT",
  properties: {
    answer:   { type: "STRING" },
    insights: { type: "ARRAY", items: { type: "STRING" } },
    chart: {
      type: "OBJECT",
      properties: {
        type:  { type: "STRING", enum: ["bar", "line", "pie", "scatter", "none"] },
        x:     { type: "STRING" },               // 그룹 기준 열
        y:     { type: "STRING" },               // 값 열
        agg:   { type: "STRING", enum: ["sum", "avg", "count", "min", "max", "none"] },
        sort:  { type: "STRING", enum: ["x_asc", "y_desc", "y_asc", "none"] },
        limit: { type: "INTEGER" },
        filters: { type: "ARRAY", items: { type: "OBJECT", properties: {
          column: { type: "STRING" }, op: { type: "STRING", enum: ["eq","ne","gt","lt","gte","lte","contains"] }, value: { type: "STRING" } } } }
      },
      required: ["type"]
    },
    followups: { type: "ARRAY", items: { type: "STRING" } }
  },
  required: ["answer", "chart"]
};

const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent`, {
  method: "POST",
  headers: { "Content-Type": "application/json", "x-goog-api-key": API_KEY },
  body: JSON.stringify({
    systemInstruction: { parts: [{ text: "당신은 데이터 분석가입니다. 열 정보와 데이터: ..." }] },
    contents: [...history, { role: "user", parts: [{ text: question }] }],
    generationConfig: { temperature: 0.2, responseMimeType: "application/json", responseSchema: ANSWER_SCHEMA }
  })
});
```

## 로컬 실행

빌드 과정이 없는 순수 HTML/CSS/JS 앱입니다.

```bash
git clone https://github.com/djai32521/Chat_With_CSV.git
cd Chat_With_CSV
npx serve .        # 또는 python -m http.server 8080
```

## 파일 구조

```
index.html   화면 구조 + SEO 메타태그 + JSON-LD
app.js       CSV 파서, 타입 추론, 질의 실행 엔진, SVG 차트, Gemini 호출, 데모
i18n.js      한국어/영어 문구
styles.css   스타일 (반응형)
```

## 시리즈: Google AI Studio 앱 17선

1. AI 영수증 분석기 · 2. AI 재무 리포트 탐색기 · 3. AI 낭독 동화책 메이커 · **4. CSV와 대화하기** ← 지금 보는 앱 · 5. 마법사 체스 3D · 6. 데스크 레이서 · 7. 3D 털 시뮬레이션 · 8. AI 아케이드 게임 생성기 · 9. 웹사이트 접근성·성능 점검기 · 10. 펠리컨 캠퍼스 퀘스트 · 11. AI 굿즈 스토어 · 12. 포르테피아노 콘서트홀 음향 · 13. 알파인 피크 · 14. 쿠리어 필드 · 15. 참새 시뮬레이터 · 16. 시계태엽 성소 · 17. 에펠탑 3D

## 라이선스

MIT

---

### English

**Chat with CSV** — a serverless AI data analyst built with Google AI Studio (Gemini API). Upload a CSV and ask questions in plain language. Gemini returns an answer, insights and a chart *query spec* via structured output; the app then computes the chart exactly from your raw data (bar, line, donut, scatter with trend line and correlation). Try it without a key at `?demo`. Korean by default, English via the top-right toggle. Your API key and data never leave your browser except for calls to the Gemini API.
