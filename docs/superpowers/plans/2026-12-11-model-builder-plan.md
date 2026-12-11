# 모델 빌더 v1 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 상악·하악·교합 스캔(STL/PLY/OBJ)을 불러와 교합 위치를 유지한 채, 바닥 개방형 할로우 + 기본형 힌지가 달린 출력용 상·하악 모델 STL을 만드는 오프라인 브라우저 앱.

**Architecture:** 기하 연산은 UI와 분리된 순수 TypeScript 모듈(`src/geom/`)로 두고 Vitest로 테스트한다. 불리언·레벨셋은 manifold-3d(WASM), 최근접점·광선 검사는 three-mesh-bvh. 무거운 연산은 Web Worker(`src/worker/`)에서 돌리고, UI(`src/ui/`)는 6단계 마법사 + Three.js 뷰포트. PWA로 빌드해 외부 네트워크 없이 실행.

**Tech Stack:** TypeScript, Vite, Vitest, three, three-mesh-bvh, manifold-3d, earcut(three 내장 `ShapeUtils` 사용 가능), vite-plugin-pwa.

**Spec:** `/mnt/project-files/model-builder/2026-12-11-model-builder-design.md` (승인 2026-12-11). 구현자는 spec과 이 plan을 같이 읽는다.

## Global Constraints

- 단위 mm. 내보낸 STL은 입력 좌표계 그대로(기준 = 상악). 정합 시 하악(필요하면 교합 스캔)만 움직인다.
- 상하악 상대 위치 오차 ≤ 0.05mm (내보낸 STL 좌표 기준).
- 치아·치은 스캔 표면은 다듬는 선 위쪽에서 정점 하나도 움직이지 않는다.
- 출력 STL: 바이너리, watertight, manifold, 면 방향 정상. 실패하면 내보내지 않고 문제 위치를 표시.
- 기본값: 벽 2mm, 다듬는 선 들임 1mm, 베이스 최소 두께 3mm, 최소 모델 높이 15mm, 환기 구멍 2개·지름 2mm·후방 좌우, 힌지 핀 2.0mm·구멍 여유 +0.15mm·너클 외경 8mm·너클 틈 0.3mm·최후방 치아 뒤 10mm.
- 바닥 개방형. 모델은 바닥을 플레이트에 대고 서포트 없이 출력 → 힌지 기둥은 베이스 바닥에서 시작, 45° 넘는 오버행 금지.
- 완전 오프라인: 외부 CDN·폰트·API 호출 금지. 파일은 네트워크로 나가지 않는다.
- v1 대상 브라우저: Windows Chrome/Edge. 패드는 보기만.
- 3shape UI·아이콘·이름 복제 금지. DCM 읽기 금지.
- UI 문구는 한국어.

## Review Focus

1. **스캔 메쉬가 지저분함** (중복 정점, 떨어진 작은 조각, 작은 구멍, 뒤집힌 면): 불러오기 후 정리 단계가 처리해야 하며, 내보내기가 실패하면 안 된다. → Task 2 테스트 `cleans islands and duplicate verts`.
2. **다듬는 선을 바닥 평면에 투영한 2D 다각형이 자기교차** (언더컷·급한 굴곡): 베이스 벽이 꼬이면 안 된다. 투영 다각형을 단순화해서 자기교차를 없앤다. → Task 6 테스트 `self-intersecting projected loop is repaired`.
3. **치아가 매우 낮거나 높은 경우 자동 높이**: 최소 15mm 보장, 다듬는 선 최저점 아래 3mm 보장 둘 다. → Task 6 테스트 `auto height respects both minimums`.
4. **큰 스캔 (삼각형 50만~100만 개)**: UI가 멈추면 안 된다. 모든 기하 연산은 Worker. → Task 10 수동 확인 + Task 7 성능 테스트(합성 50만 삼각형, 30초 이내).
5. **상하악이 겹쳐 있는 교합 (스캔 오차로 관통)**: 정합 단계는 경고만 하고 위치를 바꾸지 않는다. 힌지는 겹침과 무관하게 생성. → Task 4 테스트 `overlapping arches are reported, not moved`.

---

## File Structure

```
dental-model-builder/
  package.json, vite.config.ts, tsconfig.json, index.html
  src/geom/
    mesh.ts          IndexedMesh 타입, 병합·정리·연결요소·경계루프·법선
    io.ts            STL/PLY/OBJ 읽기, 바이너리 STL 쓰기
    roles.ts         파일명으로 상/하/교합 추정
    register.ts      교합 상태 판정, 3점 Kabsch, ICP
    frame.ts         교합평면 피팅, 교합 좌표계 변환
    trim.ts          다듬는 선(자동/직접), 메쉬 자르기
    base.ts          자동 높이, 바닥까지 벽 돌출, 바닥 막기
    hollow.ts        SDF 공동, 바닥 개방, 환기 구멍
    hinge.ts         힌지 너클·기둥 생성
    manifold.ts      manifold-3d 초기화, IndexedMesh ↔ Manifold 변환, 검증
    pipeline.ts      단계별 파라미터 → 최종 상/하악 메쉬
  src/worker/geom.worker.ts   pipeline 호출을 메시지로 감싼 Worker
  src/ui/                      마법사, 뷰포트, 단계별 패널
  tests/fixtures/synth.ts      합성 악궁 생성기 (실제 스캔 없이 테스트)
  tests/geom/*.test.ts
```

## 공통 타입 (Task 1에서 정의, 모든 Task가 사용)

```ts
// src/geom/mesh.ts
export interface IndexedMesh { positions: Float32Array; indices: Uint32Array; }
export type Vec3 = [number, number, number];
export interface Mat4 { m: Float64Array } // column-major 4x4
export interface Frame { origin: Vec3; x: Vec3; y: Vec3; z: Vec3 } // z = 교합평면 법선(치아 쪽 +)
export type Arch = 'upper' | 'lower';
```

---

### Task 1: 프로젝트 뼈대 + 메쉬 입출력 + 합성 테스트 데이터

**Files:**
- Create: 프로젝트 설정 파일 일체, `src/geom/mesh.ts`(타입만 + `vertexCount`, `triCount`), `src/geom/io.ts`, `tests/fixtures/synth.ts`, `tests/geom/io.test.ts`

**Interfaces:**
- Produces: `readMesh(buf: ArrayBuffer, filename: string): IndexedMesh` (확장자로 STL/PLY/OBJ 판별, STL은 ASCII/바이너리 자동 판별, 정점 병합 tol 1e-5mm), `writeBinaryStl(mesh: IndexedMesh): ArrayBuffer`
- Produces: `synthArch(opts: { arch: Arch; teeth?: number; radius?: number; tris?: number }): IndexedMesh` — 교합평면 z=0, 치아 쪽 +z(상악은 -z 방향으로 치아가 향하도록 뒤집어 상하악이 0.2mm 간격으로 마주보게), 아래쪽 가장자리가 들쭉날쭉한 열린 U자 표면. 모든 기하 테스트가 이것을 사용.

- [ ] **Step 1:** `npm create vite` (vanilla-ts), `three three-mesh-bvh manifold-3d` 와 `vitest vite-plugin-pwa` 설치, `git init`.
- [ ] **Step 2: 실패하는 테스트** `tests/geom/io.test.ts`
  - `round-trips binary STL`: `readMesh(writeBinaryStl(m),'a.stl')`의 triCount·bbox가 원본과 1e-4 이내 동일.
  - `reads ASCII STL`: 삼각형 2개짜리 ASCII 문자열 → triCount 2, 정점 4(병합).
  - `reads PLY and OBJ`: 같은 사면체를 PLY(ascii)·OBJ 문자열로 → triCount 4, vertexCount 4.
- [ ] **Step 3:** `npx vitest run tests/geom/io.test.ts` → FAIL.
- [ ] **Step 4:** 구현. 파싱은 three의 `STLLoader`/`PLYLoader`/`OBJLoader`로 BufferGeometry를 얻고 `BufferGeometryUtils.mergeVertices`로 인덱싱.
- [ ] **Step 5:** 테스트 PASS 확인 → commit `feat: mesh io and synthetic fixtures`.

### Task 2: 메쉬 정리와 위상 유틸

**Files:** Modify `src/geom/mesh.ts`, Test `tests/geom/mesh.test.ts`

**Interfaces:**
- Produces: `cleanMesh(m: IndexedMesh, opts?: { minIslandRatio?: number }): IndexedMesh` (중복 정점 병합, 퇴화 삼각형 제거, 가장 큰 연결요소 대비 `minIslandRatio`(기본 0.02) 미만 조각 제거, 면 방향 일관화)
- Produces: `boundaryLoops(m): Uint32Array[]` (정점 인덱스 순서 루프, 긴 것부터), `vertexAdjacency(m): Uint32Array[]`, `applyMat4(m, T: Mat4): IndexedMesh`, `bbox(m): {min: Vec3; max: Vec3}`

- [ ] **Step 1: 실패하는 테스트**
  - `cleans islands and duplicate verts`: synthArch + 떨어진 삼각형 3개 + 복제된 정점 → 결과 triCount = synthArch triCount.
  - `boundary loop of open arch`: synthArch의 `boundaryLoops` 길이 1, 루프가 닫혀 있음(첫·끝 정점이 인접).
- [ ] **Step 2:** FAIL 확인 → **Step 3:** 구현 → **Step 4:** PASS → **Step 5:** commit `feat: mesh cleanup and topology utils`.

### Task 3: 파일 역할 추정

**Files:** Create `src/geom/roles.ts`, Test `tests/geom/roles.test.ts`

**Interfaces:** Produces `guessRole(filename: string): 'upper' | 'lower' | 'bite' | null`

- [ ] **Step 1: 실패하는 테스트** `guesses roles`: `UpperJaw.stl`→upper, `maxilla_scan.ply`→upper, `상악.stl`→upper, `LowerJaw.stl`→lower, `mandibular.obj`→lower, `하악.stl`→lower, `bite_buccal.stl`→bite, `occlusion.stl`→bite, `교합.stl`→bite, `scan1.stl`→null. 대소문자 무시.
- [ ] **Step 2–5:** FAIL → 구현(키워드 표) → PASS → commit `feat: guess scan roles from filename`.

### Task 4: 교합 판정과 정합

**Files:** Create `src/geom/register.ts`, Test `tests/geom/register.test.ts`

**Interfaces:**
- Produces: `occlusionStatus(upper, lower): { inOcclusion: boolean; minGap: number; overlapArea: number }` — `inOcclusion` = 최근접 거리 ≤ 3mm이고 관통 면적 ≤ 전체 교합면의 5%. (three-mesh-bvh `closestPointToPoint`)
- Produces: `kabsch(src: Vec3[], dst: Vec3[]): Mat4` (점 3개 이상, 강체 변환), `icp(moving: IndexedMesh, fixed: IndexedMesh, init: Mat4, opts?: { iters?: number; maxDist?: number }): { T: Mat4; rms: number }` (점-평면, 기본 50회, maxDist 1mm, 샘플 5000점)

- [ ] **Step 1: 실패하는 테스트**
  - `kabsch recovers rigid transform`: 임의 회전·이동 적용한 3점 → 역변환 오차 < 1e-6.
  - `icp aligns lower to bite within 0.05mm`: synthArch(lower)를 2°·1mm 어긋나게, 원래 위치를 fixed로 → 결과 rms < 0.02, 정점 최대 오차 < 0.05.
  - `detects occlusion`: synth 상·하악 원위치 → inOcclusion true; 하악을 -10mm 이동 → false.
  - `overlapping arches are reported, not moved`: 하악을 +0.5mm 올려 관통 → `overlapArea > 0`, 함수는 입력 메쉬를 수정하지 않음.
- [ ] **Step 2–5:** FAIL → 구현 → PASS → commit `feat: occlusion check and registration`.

### Task 5: 교합평면과 좌표계

**Files:** Create `src/geom/frame.ts`, Test `tests/geom/frame.test.ts`

**Interfaces:**
- Produces: `fitOcclusalFrame(upper: IndexedMesh, lower: IndexedMesh): Frame` — 상·하악이 마주보는 면(서로 2mm 이내 정점들)에 최소제곱 평면 피팅. z는 상악 쪽이 +. x는 좌우(정중시상면 법선), y는 전방(악궁 앞쪽 = U자 볼록한 방향). origin = 피팅 점들의 중심.
- Produces: `tiltFrame(f: Frame, rollDeg: number, pitchDeg: number): Frame`, `toFrame(f): Mat4`, `fromFrame(f): Mat4`

- [ ] **Step 1: 실패하는 테스트** `fits synthetic occlusal plane`: synth 상하악을 임의 회전 R → 결과 z와 R·(0,0,1) 각도 < 1°, y와 R·(0,1,0) 각도 < 5°.
- [ ] **Step 2–5:** FAIL → 구현 → PASS → commit `feat: occlusal plane frame`.

### Task 6: 다듬는 선, 자르기, 베이스

**Files:** Create `src/geom/trim.ts`, `src/geom/base.ts`, Test `tests/geom/trim.test.ts`, `tests/geom/base.test.ts`

**Interfaces:**
- Produces: `type TrimLine = { controlPoints: Vec3[]; pathVerts: Uint32Array }` (pathVerts = 메쉬 정점으로 이루어진 닫힌 루프)
- Produces: `autoTrimLine(m: IndexedMesh, insetMm = 1): TrimLine` — 경계루프로부터 메쉬 위 측지거리(정점 그래프 Dijkstra)가 insetMm인 등고선을 따라 제어점 24개 균등 샘플 → `pathFromControlPoints`.
- Produces: `pathFromControlPoints(m, pts: Vec3[]): TrimLine` — 각 제어점을 최근접 정점에 스냅, 연속 제어점 사이를 정점 그래프 최단경로로 연결, 닫음. (직접 그리기도 이 함수 사용)
- Produces: `cutAlongTrim(m, t: TrimLine, frame: Frame, arch: Arch): IndexedMesh` — pathVerts를 벽으로 보고 교합면 쪽(상악은 frame z 최소, 하악은 z 최대 정점)에서 flood fill, 도달한 삼각형만 남김. 남은 메쉬의 경계루프 = pathVerts.
- Produces: `autoHeight(cut: IndexedMesh, frame, arch, opts?: { minBase?: number; minHeight?: number }): number` — 교합평면에서 다듬는 선 최저점(상악은 최고점)까지 거리 + minBase(3), 단 minHeight(15) 이상.
- Produces: `extrudeToBase(cut, frame, arch, heightMm: number): IndexedMesh` — 경계루프 각 정점을 frame z 방향으로 바닥 평면(z = -height, 상악은 +height)에 투영해 벽 쿼드 생성, 바닥은 투영 2D 다각형을 `ShapeUtils.triangulateShape`로 막음. 투영 다각형이 자기교차하면 자기교차가 사라질 때까지 2D에서 루프를 라플라시안 스무딩(바닥 쪽 정점만, 스캔 정점은 불변).

- [ ] **Step 1: 실패하는 테스트**
  - `auto trim line is closed and inset`: synthArch → pathVerts 닫힘, 모든 정점의 경계까지 측지거리 0.7–1.5mm.
  - `manual points produce closed path`: 제어점 6개 → 닫힌 루프, 모든 제어점에서 0.5mm 이내 정점 포함.
  - `cut keeps teeth side untouched`: cut 결과의 모든 정점이 원본 정점과 위치 동일(인덱스 매핑으로 검사).
  - `auto height respects both minimums`: 얕은 synth(치은 4mm) → 15; 깊은 synth(치은 18mm) → 21.
  - `base is watertight`: extrudeToBase 결과를 `toManifold`(Task 7) 대신 여기서는 모든 간선이 정확히 2개 삼각형에 공유되는지로 검사.
  - `self-intersecting projected loop is repaired`: 경계에 언더컷 주름을 넣은 synth → 결과 watertight이고 바닥 다각형이 단순.
- [ ] **Step 2–5:** FAIL → 구현 → PASS → commit `feat: trim line, cut and base extrusion`.

### Task 7: manifold 래퍼, 할로우, 검증·내보내기

**Files:** Create `src/geom/manifold.ts`, `src/geom/hollow.ts`, Test `tests/geom/hollow.test.ts`

**Interfaces:**
- Produces: `getManifold(): Promise<ManifoldToplevel>` (한 번만 `Module()`+`setup()`), `toManifold(m: IndexedMesh): Manifold` (실패 시 `MeshInvalidError` with 문제 간선 위치), `fromManifold(x: Manifold): IndexedMesh`, `validateForPrint(x: Manifold): { ok: boolean; problems: Vec3[] }`
- Produces: `interface HollowParams { wall: number; ventCount: number; ventDia: number }`, `DEFAULT_HOLLOW`
- Produces: `hollowOpenBottom(solid: Manifold, frame: Frame, arch: Arch, p: HollowParams): Manifold` — BVH 부호거리로 `Manifold.levelSet(sdf, bounds, 0.3, wall)` 공동 생성(내부 깊이 ≥ wall인 영역), 공동을 바닥 평면 밖으로 1mm 연장한 프리즘과 합쳐 바닥 개방, 후방 좌우 옆면 아래쪽(바닥에서 ventDia 높이)에 수평 원통 구멍. `solid.subtract(...)`.

- [ ] **Step 1: 실패하는 테스트**
  - `hollow keeps minimum wall`: synth 베이스 → 결과 외피와 내부 공동 사이 최소 거리 ≥ wall - 0.3.
  - `bottom is open`: 바닥 평면 위 0.1mm 단면이 링 모양(구멍 1개).
  - `vent holes exist`: 지정 위치에 광선을 쏘면 공동까지 통과.
  - `output is printable`: `validateForPrint` ok, `writeBinaryStl(fromManifold(...))` 재로드 후 watertight.
  - 성능: 합성 50만 삼각형 베이스 hollow < 30s (CI 생략 태그 `@slow`).
- [ ] **Step 2–5:** FAIL → 구현 → PASS → commit `feat: open-bottom hollow and print validation`.

### Task 8: 힌지

**Files:** Create `src/geom/hinge.ts`, Test `tests/geom/hinge.test.ts`

**Interfaces:**
- Consumes: `Frame`, Task 7의 `Manifold` 래퍼 (`getManifold()`)
- Produces: `interface HingeParams { pinDia: number; holeClearance: number; knuckleOD: number; knuckleGap: number; offsetBehind: number; axisHeight: number; armThickness: number }`, `DEFAULT_HINGE: HingeParams` (값은 Global Constraints, armThickness 4mm, axisHeight 0 = 교합평면)
- Produces: `buildHinge(upperBase: IndexedMesh, lowerBase: IndexedMesh, frame: Frame, p: HingeParams): { upperPart: Manifold; lowerPart: Manifold }` — 축 = frame x 방향, 위치 y = (두 모델 최후방 y) - offsetBehind, z = axisHeight. 상악 쪽 바깥 너클 2개, 하악 쪽 가운데 너클 1개, 각각 자기 베이스 바닥 평면에서 올라오는 기둥 + 베이스 후면과 연결하는 브리지. 기둥·브리지 아래쪽 면은 바닥 평면과 평행하거나 45° 이내.

- [ ] **Step 1: 실패하는 테스트**
  - `hinge parts do not collide`: upperPart ∩ lowerPart 부피 = 0.
  - `pin hole is coaxial`: 세 너클의 구멍 중심축 간 거리 < 0.01mm, 구멍 지름 = pinDia + holeClearance.
  - `no steep overhangs`: 각 part의 아래 방향 면 중 바닥 평면과 45° 넘게 기운 면적 = 0 (구멍 내부 원통면은 제외).
  - `respects gap`: 너클 사이 축방향 간격 = knuckleGap ± 0.01.
- [ ] **Step 2–5:** FAIL → 구현 (manifold 원통·박스 프리미티브 조합) → PASS → commit `feat: parametric hinge`.

### Task 9: 파이프라인 + Worker

**Files:** Create `src/geom/pipeline.ts`, `src/worker/geom.worker.ts`, Test `tests/geom/pipeline.test.ts`

**Interfaces:**
- Produces: `interface BuildParams { frame: Frame; trim: Record<Arch, TrimLine>; height: Record<Arch, number | 'auto'>; hollow: HollowParams; hinge: HingeParams }`
- Produces: `buildModels(upper: IndexedMesh, lower: IndexedMesh, p: BuildParams): Promise<Record<Arch, IndexedMesh>>` — cut → extrudeToBase → toManifold → hinge union → hollowOpenBottom → validateForPrint → fromManifold. 결과 좌표는 입력(상악) 좌표계.
- Worker 메시지: `{type:'build', upper, lower, params}` → `{type:'progress', step, pct}` / `{type:'done', upper, lower}` / `{type:'error', message, problems}`. ArrayBuffer는 transfer.

- [ ] **Step 1: 실패하는 테스트**
  - `end to end on synthetic arches`: 기본값으로 빌드 → 두 결과 모두 validate ok.
  - `occlusion preserved`: 결과에서 원래 치아 정점들(다듬는 선 위)의 좌표가 입력과 1e-4mm 이내 동일 → 상대 위치 오차 0.
- [ ] **Step 2–5:** FAIL → 구현 → PASS → commit `feat: build pipeline and worker`.

### Task 10: 마법사 UI

**Files:** Create `src/ui/app.ts`, `src/ui/viewport.ts`, `src/ui/steps/{load,occlusion,base,hollow,hinge,export}.ts`, `src/ui/strings.ko.ts`, Test `tests/ui/wizard.test.ts` (jsdom: 단계 이동·기본값만)

**Interfaces:** Consumes Task 1–9 전부. Produces 없음.

화면 배치는 spec 5장 스케치대로(위 단계 바, 왼쪽 3D, 오른쪽 설정 패널 + 이전/다음).

- [ ] **Step 1: 실패하는 테스트** `wizard defaults reach export`: 합성 파일 3개 주입 → 각 단계 '다음'만 눌러 export 단계 도달, 버튼 활성.
- [ ] **Step 2:** FAIL → **Step 3:** 구현:
  - 불러오기: 드래그앤드롭, `guessRole` 결과를 드롭다운으로 수정 가능, 교합 파일 선택 사항.
  - 교합: `occlusionStatus`가 false면 3점 찍기 → kabsch → icp. 교합 파일 없으면 상악↔하악 3점. 단면 보기(클리핑 평면).
  - 베이스: 교합평면 표시 + roll/pitch 슬라이더, 다듬는 선 [자동] / [직접 그리기] (표면 클릭으로 점 추가, 드래그 이동, 우클릭 삭제, "자동 선 불러와 고치기"), 높이 상악·하악 각각 슬라이더+숫자, "자동으로 되돌리기". 자동 모드면 다듬는 선 변경 시 높이 재계산.
  - 할로우·힌지: 파라미터 슬라이더, 미리보기는 Worker 결과.
  - 내보내기: `상악_model.stl`, `하악_model.stl` 다운로드. 검증 실패 시 문제 위치를 빨간 점으로 표시하고 다운로드 비활성.
- [ ] **Step 4:** PASS + 수동 확인: `npm run dev`, 합성 파일로 끝까지 진행, 50만 삼각형 파일로 UI 멈춤 없음 → commit `feat: wizard ui`.

### Task 11: 오프라인 PWA

**Files:** Modify `vite.config.ts`, Create `tests/build/offline.test.ts`

- [ ] **Step 1: 실패하는 테스트** `build has no external urls`: `npm run build` 후 `dist/` 안 모든 html/js/css/webmanifest에서 `http://`·`https://` 참조(소스맵·라이선스 주석 제외)가 0개, `manifold.wasm`이 dist에 있고 서비스워커 precache 목록에 포함.
- [ ] **Step 2:** FAIL → **Step 3:** `vite-plugin-pwa` (registerType autoUpdate, `globPatterns` 에 `**/*.{js,css,html,wasm}`), manifold wasm은 `?url` import로 번들 → **Step 4:** PASS + 수동: `npm run preview` → 한 번 열기 → 네트워크 끊고 새로고침 → 정상 실행, 설치 아이콘 표시 → commit `feat: offline pwa`.
