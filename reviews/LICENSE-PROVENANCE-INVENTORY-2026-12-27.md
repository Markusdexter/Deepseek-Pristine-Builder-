# Licence and provenance inventory — 2026-12-27

**Task:** `LICENSE-PROVENANCE-INVENTORY-20261227`  
**Claim:** issue #28  
**Lock:** `locks/LICENSE-PROVENANCE-INVENTORY-20261227`  
**Work branch:** `workbench/license-provenance-inventory-20261227`  
**Canonical snapshot:** `main@fa13507b1c9465eb2f37920002cd920f59033205fb833130b0d53d5795d24f3c`  
**Git tree:** `fa13507b1c9465eb2f37920002cd920f59033205fb833130b0d53d5795d24f3c`  
**Scope:** read-only metadata and licence/provenance screening. No source, asset, licence or package files changed.

## 1. Executive decision

**Distribution recommendation: NO-GO for the current unfiltered 80-file repository snapshot.** This is a conservative release-control decision, not a finding that the user lacks ownership. The repository has no root `LICENSE`, `COPYING`, `NOTICE`, third-party notices, dependency manifest, SBOM, or per-file provenance manifest. Most files do not contain a per-file SPDX identifier, copyright statement, author attribution, or explicit redistribution grant.

A repository-wide licence cannot be inferred from its name, GitHub visibility, the fact that an artifact is in the repository, a source URL, or an embedded third-party notice. Unknown rights remain unknown. Do not distribute unknown or restricted material until the actual owner/source and licence are verified.

**Safe interim policy:** preserve all files internally; include no unknown-rights or third-party-derived assets in public single-file or split packages. Any future package must use an explicit allowlist with a reasoned inclusion decision for every file.

## 2. Snapshot and method

- Canonical main: `fa13507b1c9465eb2f37920002cd920f59033205fb833130b0d53d5795d24f3c`.
- Tree: 85 entries, 80 blobs, 5 directories.
- Total tracked blob bytes: 8,509,365 bytes.
- The previous main baseline `e86931d1d86c23dd871953a93ab11dacbd1cf6bc7686ab5e6cd128f114e469a3` is an ancestor; current main is 2 commits ahead and 0 behind. Those commits added `src/tau-coefficient.mjs`, `src/test-tau-coefficient.mjs`, `src/ballistics.mjs`, `src/test-ballistics.mjs` and updated `STATE.md` / `ledger.jsonl`.
- All 80 tree entries were inventoried by exact Git blob object ID and byte size. Text and structured files were screened for common SPDX, copyright, licence, author, source and restriction markers. The PDF was inspected only at its PDF metadata/header level; the `.fmx` JSON wrapper was inspected but its compressed HTML/WASM payload was not decompressed or independently audited.
- The 40-character IDs below are Git blob object IDs (Git SHA-1 object identifiers in this repository), **not raw-file SHA-256 digests**. No raw SHA-256 values are claimed.
- No upstream websites were consulted in this repository-only pass. Source URLs recorded inside repository files are treated as provenance leads, not licence verification.
- No local build, browser test, dependency audit or malware scan is claimed.

## 3. Verified repository-level findings

1. No root `LICENSE`, `COPYING`, `NOTICE`, `THIRD_PARTY_NOTICES`, `package.json`, lockfile, SPDX manifest or SBOM exists in this snapshot.
2. There is no root `README.md` explaining repository ownership, contribution terms or redistribution policy.
3. No reviewed application README provides a licence grant: `aethermix-pro/README.md` and `aurora-daw/README.md` describe the applications but contain no SPDX/copyright/licence notice.
4. The inspected DSP source and test modules under `src/` contain technical comments and formula attributions but no per-file SPDX or copyright notice.
5. The tracked tree includes third-party-derived skills content, generated/compiled HTML artifacts, a compressed VST-effect project export and a Google Docs-produced PDF. Those classes require more provenance than ordinary hand-authored source.
6. A notice inside one bundled component does not grant rights to the complete containing HTML file.

## 4. Specific provenance and licence evidence

### 4.1 Skills collection — high risk

`Top_featured_skills_SKILL.md_collection.md` (1,570,029 bytes; blob `eebee1432262f423e838425fb7cf44c4961b894a74d48083d8edecf73394407e`) identifies itself as `mattpocock/skills`, says 41 skills indexed / 38 SKILL.md files retrieved, and includes explicit upstream source URLs. At least one included skill also cites `humanlayer/skills`.

**Verified:** the file is a collection of externally sourced skill documents and carries source URLs.  
**Unknown:** exact upstream commit(s), licence text in effect for each source file, modification status, contributor rights, and whether redistribution of the collected content is permitted.  
**Decision:** exclude from public packages until each upstream source and licence is verified at an immutable revision. A single repository-level licence from either upstream project must not be assumed to cover all mixed sources.

### 4.2 REA-SEM-BLY VST effect export — high risk

`REA-SEM-BLY_v45.fmx` (536,300 bytes; blob `8badb775611b1793b8fd84234a5227ca2c97e7956bfc1121bd706a4bde7520b4`) is JSON with fields including version `1.1.0`, project/space identifiers, `spaceVersion: 45`, name `REA-SEM-BLY`, type `vst_effect`, compressed `html` and `wasm` payloads, parameter metadata and an opaque signature.

**Verified:** it is a structured plugin/project export with opaque embedded payloads.  
**Unknown:** original author, exporter/tool terms, embedded HTML/WASM dependencies, WASM origin, signature verification procedure and redistribution licence.  
**Decision:** quarantine from public distribution until the payload is extracted, inventoried, scanned and matched to an explicit licence/provenance record. The presence of a signature field is not proof of authorship or licence.

### 4.3 iOS Game Kernel PDF — high risk

`iOS Game Kernel.pdf` (4,372,969 bytes; blob `f2ea3203805cde241a758abe87290dcdaad8b6072af9a6cc32aa9e12d50134c2`) has PDF header metadata showing title `iOS Game Kernel` and producer `Skia/PDF m160 Google Docs Renderer`. The inspected PDF metadata includes a hyperlink to a Gemini app URL.

**Verified:** Google Docs renderer metadata and a Gemini URL are present in the PDF's metadata objects.  
**Unknown:** author, originating document, whether the Gemini URL identifies a source or merely a related link, copyright status, and redistribution permissions. Page text/images were not fully extracted in this pass.  
**Decision:** keep internal; obtain the source document and written distribution rights before packaging.

### 4.4 Embedded Tailwind notice — partial evidence only

`phoenix-html-preview 7.html` (353,621 bytes; blob `8b65dd6da4add287258e863a8c6c0840a78d4c98a4efd2ed99c09eaa73f1090c`) contains the banner `tailwindcss v3.4.18 | MIT License` at line 782.

The same HTML begins with a Meta AI artifact wrapper referencing `meta.ai`, `staging.ecto1.ai` and artifact identity/session handling.

**Verified:** an embedded Tailwind CSS v3.4.18 MIT notice exists.  
**Unknown:** whether the full notice and required MIT text are retained, all other bundled dependencies and their licences, source project, ownership of the surrounding app, and whether the Meta artifact wrapper can legally/technically be redistributed outside its platform.  
**Decision:** do not mark the complete HTML as MIT-licensed. Preserve the embedded Tailwind notice and audit all other bundled code separately.

### 4.5 AetherMix Pro and AURORA

The tracked AetherMix files include `aethermix-pro/README.md`, `index.html`, and four JavaScript modules. The AURORA files include `aurora-daw/README.md`, `index.html`, three JavaScript modules and `styles.css`.

The inspected READMEs and source headers describe the applications and Web Audio architecture but do not identify a licence, copyright owner, source commit from an upstream repository, or third-party dependency inventory. AURORA's HTML imports Google Fonts from `fonts.googleapis.com`.

**Decision:** treat both application folders as all-rights-reserved/permission-not-established for external distribution until the author confirms ownership and chooses a licence. Record the Google Fonts external dependency and provide a self-hosted/offline alternative only after its terms are verified.

### 4.6 Compiled/generated HTML artifacts

`React Artifact.html` and `React Artifact 2.html` are large compiled HTML bundles with minified runtime code and no obvious file-level licence/copyright statement found in the screening. `gemini-code-1795473483446.html` and `gemini-code-1795481016454.html.txt` are byte-identical artifacts by Git blob identity; the filenames suggest a generated/imported origin, but do not prove who authored the code or which model/platform terms apply. Other HTML prototypes similarly lack reliable provenance declarations.

**Decision:** quarantine these bundles from public distribution until their source projects, bundled libraries, licences, and any platform-generated wrapper terms are documented. Do not infer that a generated artifact is free of third-party code.

### 4.7 Research notes that mention external licences or datasets

- `Relevant Information.md` lines 21, 27, 34 and 95–98 instruct the reader to check licences; it notes JUCE GPL/commercial terms, Faust GPL/LGPL mix, and candidate FFT libraries. These are research notes, not evidence that the repository contains those libraries.
- `Lifehacks.html` line 733 mentions JUCE as GPL/commercial. No JUCE source directory was found in the tracked tree.
- `universal_ai_daw_deepmind_audio_research_blueprint.md` lines 121–131 describes Slakh2100, GuitarSet, MusicNet, FMA, MUSDB18-HQ, MedleyDB, MoisesDB, MTG-Jamendo and MusicCaps. These are recommendations/reference datasets; no dataset files were found in this repository tree. The document itself does not grant rights to the datasets.
- `text 6.txt` mentions MEGAMI under CC BY-NC-SA 4.0 and a MIT-licensed tool. These are references, not proof that any such code or weights are included here.
- `100_x5f_Algorithms_x5f_Maths_x5f_and_x5f_Implementation_x5f_Order.md` cites external references including OpenIPC. Citation is not a licence grant.
- `Top_featured_skills_SKILL.md_collection.md` is different: it contains actual third-party skill text, not just bibliographic references, and therefore requires a stronger file-by-file upstream licence audit.

## 5. Exact duplicate-content groups

The following pairs share identical Git blob IDs. Preserve both paths; do not delete, rename or silently deduplicate them.

- Git blob `556bc65585b42298d5597bd420e03c476975b268f9c1731356e36091e863a66e`: `ELITE_v2.md`, `ELITE_v2.txt`.
- Git blob `d9eefc4e0b5c94fdb27c362fa3f689739241a453afe349c09bd26454a7ae3459`: `Lifehacks.html`, `text.txt`.
- Git blob `45a414a167b17685fe5844a8eba88e4f483c6ce10e6e45eb9d5966534d9b2ada`: `gemini-code-1795473483446.html`, `gemini-code-1795481016454.html.txt`.
- Git blob `8ed51946c3cf1a9c5a022071b826ea3dd28b4e0f84556839a5a943733c9817d4`: `text 4.txt`, `text 5.txt`.

These are exact-byte identity observations based on Git blob IDs. They do not prove common authorship or licensing.

## 6. Per-file inventory

Every tracked blob in the canonical snapshot is listed below. Sizes are exact Git tree byte sizes. The final column is a conservative screening classification, not a legal opinion.

| Repository path | Bytes | Git blob object ID | Screening classification |
|---|---:|---|---|
| `100_x5f_Algorithms_x5f_Maths_x5f_and_x5f_Implementation_x5f_Order.md` | 52290 | `936e8487ae246281d4f6179eb117d5d8ab8b7a854a45a04afa73e962b8ee15f8` | Project document/application artifact; no per-file licence found — HOLD |
| `Code Adjustor.html` | 23951 | `cdf77da55b5b7327ebefb404a4b8f229ba56ad74dbef26505ed260d50ed77761` | Project document/application artifact; no per-file licence found — HOLD |
| `ELITE_v2.md` | 8284 | `556bc65585b42298d5597bd420e03c476975b268f9c1731356e36091e863a66e` | Project specification with cited sources; no document licence found — HOLD |
| `ELITE_v2.txt` | 8284 | `556bc65585b42298d5597bd420e03c476975b268f9c1731356e36091e863a66e` | Project specification with cited sources; no document licence found — HOLD |
| `FLOW_BROWSER_BUILD_128_TASK_ENVELOPE_V16.md` | 19631 | `74f0eb82177918d31f31dc7d3cb501a72e0ba4ca469c8e6c72f82f3791928866` | Project document/application artifact; no per-file licence found — HOLD |
| `INTAKE-2026-12-25.md` | 1226 | `ef2809442421c077e6e87eb2ef1ee750ed3080f40631db1569f025c5be99d777` | Internal project/governance record; not cleared for external redistribution |
| `Information.md` | 14113 | `d9391254afce97a54de30afb3a441f97de4d330f3bc0b5ce7cbf5b716b44e925` | Project document/application artifact; no per-file licence found — HOLD |
| `LOCKED IN LAW RULES.md` | 28684 | `fe0beca300c47d2cf9fb4c847565ae9496ba4eb3402a017f80b3713d30a73fef` | Project document/application artifact; no per-file licence found — HOLD |
| `Lifehacks Deep Laws Rules.md` | 31446 | `67663a02d108f700c84b0c388ddbcda5e18209455b6b149ede2a46f313735881` | Project document/application artifact; no per-file licence found — HOLD |
| `Lifehacks.html` | 99832 | `d9eefc4e0b5c94fdb27c362fa3f689739241a453afe349c09bd26454a7ae3459` | Project document/application artifact; no per-file licence found — HOLD |
| `Oracle Information.md` | 31424 | `95cb5e4d525ef33deedda3cc69ba3bd0985ea238247ba1c82fc094c023abad90` | Project document/application artifact; no per-file licence found — HOLD |
| `REA-SEM-BLY_v45.fmx` | 536300 | `8badb775611b1793b8fd84234a5227ca2c97e7956bfc1121bd706a4bde7520b4` | OPAQUE HTML/WASM EXPORT; author/licence unknown — HOLD |
| `React Artifact 2.html` | 223377 | `2cf9e0911c9df5425e64569ee298b9ddc9281ef75d6599465bf8e4c07bb1f24c` | Compiled/generated HTML artifact; bundled dependency rights unresolved — HOLD |
| `React Artifact.html` | 256515 | `42b6486006a4437a4ede945b7e2814f031867abce0de8dfb8d400c8117917380` | Compiled/generated HTML artifact; bundled dependency rights unresolved — HOLD |
| `Relevant Information.md` | 14496 | `0e860905a31d325bcc8f957ce32a9b6d413b646c0a67f87d2f1be3f13dee6d8e` | Project document/application artifact; no per-file licence found — HOLD |
| `STATE.md` | 1195 | `39815eacea1c81a157d459c06ce692282ede29477f280a482c2c7aea84ebe487` | Internal project/governance record; not cleared for external redistribution |
| `State.md.md` | 15790 | `65f4cc13072a629781f76b71238b3366ccea9ac57af34e6243d0bddab67dbf92` | Internal project/governance record; not cleared for external redistribution |
| `Top_featured_skills_SKILL.md_collection.md` | 1570029 | `eebee1432262f423e838425fb7cf44c4961b894a74d48083d8edecf73394407e` | THIRD-PARTY DERIVED CONTENT; upstream licence unverified — HOLD |
| `aethermix-pro/README.md` | 1473 | `6c4ce5c708e0d91c87c38963a331a77480d3c2fd1dfdcfbb025b02acb0382284` | Application source; no per-file licence/author notice found — HOLD |
| `aethermix-pro/index.html` | 4709 | `9edc954e975d7d93bfa8091a8efd403b5b297a0194392f6516c5d508b7b0497e` | Application source; no per-file licence/author notice found — HOLD |
| `aethermix-pro/src/effects.js` | 4249 | `ae9db054b0b3aca48b5ee035588746c6f8c656048be9292c3d8d16b986539a80` | Application source; no per-file licence/author notice found — HOLD |
| `aethermix-pro/src/engine.js` | 4709 | `96678d4844ff01909386a8633c070431e5d0d0d62e6941edf498fbffdc5b1b91` | Application source; no per-file licence/author notice found — HOLD |
| `aethermix-pro/src/main.js` | 6116 | `0a3493487873d0a64395715e2452905deadf4154781cc8c007fbe8cd7deb04b5` | Application source; no per-file licence/author notice found — HOLD |
| `aethermix-pro/src/metering.js` | 3973 | `c928743edf545e73c828c030dcee79c4ee5572157e53898d38e7c515d5262ef5` | Application source; no per-file licence/author notice found — HOLD |
| `aurora-daw/README.md` | 1260 | `9bf13e632647dffc7283f835b1e4dd743c614bd2132c854bf85b656b33507a95` | Application source; no per-file licence/author notice found — HOLD |
| `aurora-daw/index.html` | 3453 | `7624f48b8b300c1493045ec9f666dd9b4762756b414017cb6369438ddb7f4571` | Application source; no per-file licence/author notice found — HOLD |
| `aurora-daw/js/audio-engine.js` | 2744 | `b871b5ef0a15e8c4b10520d864c610e12b408f0698e662a49dd0efeb8a5659ad` | Application source; no per-file licence/author notice found — HOLD |
| `aurora-daw/js/main.js` | 759 | `23a7fc6cce94563a32e161ac27feab9171a8f98fbe069c1b4574403dcba58405` | Application source; no per-file licence/author notice found — HOLD |
| `aurora-daw/js/ui.js` | 1330 | `f96b7a927e1103f723b839520c907301fa4ed4994816720b61d092484de9a1a7` | Application source; no per-file licence/author notice found — HOLD |
| `aurora-daw/styles.css` | 8134 | `ddff9cbdd942754943db6a8c78b01641e7c5312c135b5915ce24316ece53dcbc` | Application source; no per-file licence/author notice found — HOLD |
| `checkpoint-tier3-290-index.html` | 100249 | `e9887aaad18963f1e1cfa6c4d3c88a84199eaf17bb7ef93266f3439f10285003` | Project document/application artifact; no per-file licence found — HOLD |
| `deepseek_text_20261122_0886d9.txt` | 47015 | `a0480865560271c00ce4d7c4dc29bfb14eb6a6ca65592b1a0cba82a37d7ac31a` | Project document/application artifact; no per-file licence found — HOLD |
| `gemini-code-1795473483446.html` | 64268 | `45a414a167b17685fe5844a8eba88e4f483c6ce10e6e45eb9d5966534d9b2ada` | Generated/imported code artifact by filename; provenance/licence not established — HOLD |
| `gemini-code-1795481016454.html.txt` | 64268 | `45a414a167b17685fe5844a8eba88e4f483c6ce10e6e45eb9d5966534d9b2ada` | Generated/imported code artifact by filename; provenance/licence not established — HOLD |
| `godmode-master-compendium.md` | 22355 | `baba820177761bd1480bb2f42b4ce8dd2492b280f03dbbd7a377a68a7714bfbf` | Project document/application artifact; no per-file licence found — HOLD |
| `godmode_local.html` | 9612 | `756f88f7d393d3dea0a22b029fcbd7302a151c3244658457e04de9920276c309` | Project document/application artifact; no per-file licence found — HOLD |
| `golden-curves.json` | 704 | `d21ca5ed7419c76cca9ecd773985c05856dd200369c27dc934510c3cdf635c4e` | Data/fixture; origin and licence not documented — HOLD |
| `iOS Game Kernel.pdf` | 4372969 | `f2ea3203805cde241a758abe87290dcdaad8b6072af9a6cc32aa9e12d50134c2` | GOOGLE DOCS PDF; Gemini link in metadata; author/licence unknown — HOLD |
| `ledger.jsonl` | 494 | `a42a08466cfed72350830bd3b2ef740f91b5b7b70376d62fad36637ab8044934` | Internal project/governance record; not cleared for external redistribution |
| `phoenix-html-preview 2.html` | 14696 | `c57517602c8efda4a48dd3f8d3390c71dedefd31a9537cf307f8808ddf6c6e17` | Project document/application artifact; no per-file licence found — HOLD |
| `phoenix-html-preview 4.html` | 87991 | `43b817fd9ea4800a30d3451cc6b82a541123ba37fd9d86687babf88bfc452687` | Project document/application artifact; no per-file licence found — HOLD |
| `phoenix-html-preview 7.html` | 353621 | `8b65dd6da4add287258e863a8c6c0840a78d4c98a4efd2ed99c09eaa73f1090c` | Tailwind 3.4.18 MIT notice embedded; whole artifact rights unresolved — HOLD |
| `phoenix-html-preview.html` | 70007 | `552d10444164a2de712cfab58068cef10489ddf6e9c07f5dc877dee89f5e49d8` | Project document/application artifact; no per-file licence found — HOLD |
| `spectrath-axioms-verification.md` | 41540 | `b6a21b32cfcba2a82578325283c0f343534f3a30787a69edfedb5edd7d24a35d` | Project document/application artifact; no per-file licence found — HOLD |
| `src/ballistics.mjs` | 1969 | `98c1de0602cc01dd2808c97b5247ab7695a84a21d2329d595f91e9632d3b4982` | DSP source/test; no SPDX or per-file licence notice found — HOLD |
| `src/comb-identity.mjs` | 2348 | `4719dfb1a4f11b8fbfc7d8982695b65e24fcfafd36dd79f38144f949c748e846` | DSP source/test; no SPDX or per-file licence notice found — HOLD |
| `src/dc-blocker.mjs` | 601 | `36f2b2cf2335285cd5bf29bdd9c7cf30097b24bed64e70894823c16956d357e5` | DSP source/test; no SPDX or per-file licence notice found — HOLD |
| `src/fir.mjs` | 1542 | `71e54cf56277183e1afd3279ccf95f847f8c05dcae02336c4d1e613c01629abb` | DSP source/test; no SPDX or per-file licence notice found — HOLD |
| `src/foundations.mjs` | 1717 | `379c777a11d2644e224393a9b5f0e967c5a0e17bcd8a8e46d155b9ac95512d53` | DSP source/test; no SPDX or per-file licence notice found — HOLD |
| `src/gain-computer.mjs` | 1406 | `6c757a6ae7b49994f7596da84aa1ded60f9d3399d1d08083fe0a7cc89434d77c` | DSP source/test; no SPDX or per-file licence notice found — HOLD |
| `src/lr4.mjs` | 1268 | `761880c1cc38be731140c5296a7f3e9c919415e8e6a742138789bb469b102b96` | DSP source/test; no SPDX or per-file licence notice found — HOLD |
| `src/oracle-harness.mjs` | 3121 | `c8c798fd7a692b732127e8a37f0e927a8075323d3f3467fb9635afee5034d278` | DSP source/test; no SPDX or per-file licence notice found — HOLD |
| `src/peak-detector.mjs` | 1097 | `757fbf26988656a0369f5d97cb4e1230d515577c7eca01689c46a2bd42ddc7ce` | DSP source/test; no SPDX or per-file licence notice found — HOLD |
| `src/peak-rms-combo.mjs` | 1231 | `0fb95717830b7cdd3fcacfcd2eff77e570931c3d5f4832b59d09bd7da8a89ca9` | DSP source/test; no SPDX or per-file licence notice found — HOLD |
| `src/rbj-biquad.mjs` | 3226 | `da727b1519894400a10cfe784c48dfa8568091515daf95af824182c0c5d7ba48` | DSP source/test; no SPDX or per-file licence notice found — HOLD |
| `src/rms-detector.mjs` | 919 | `e03a0e256378651552ef6e276ba97e1337fb2889955354c12e491dba01a77710` | DSP source/test; no SPDX or per-file licence notice found — HOLD |
| `src/svf.mjs` | 1429 | `d81eb8b15f4d6b9f6221b2654e33cc856269916d490edad44825a70131d34a60` | DSP source/test; no SPDX or per-file licence notice found — HOLD |
| `src/tau-coefficient.mjs` | 1248 | `48604c92af215c15e700df25273871969d7a17cec88de09001270647132a916e` | DSP source/test; no SPDX or per-file licence notice found — HOLD |
| `src/test-ballistics.mjs` | 2744 | `1a09f8120306748000d3ec1b54d1c60859304f05ee8f3b2f16f2625d7f7aa84c` | DSP source/test; no SPDX or per-file licence notice found — HOLD |
| `src/test-dc-blocker.mjs` | 1648 | `9f011ce6e54ff5d9a80d57b37a35e0a3db9c20cdb7f13a24cd51ed866431c476` | DSP source/test; no SPDX or per-file licence notice found — HOLD |
| `src/test-fir.mjs` | 2976 | `61f1c632c839af3355b68bfdcdfec777e22ac688d8b0593d97455b5abee99c8a` | DSP source/test; no SPDX or per-file licence notice found — HOLD |
| `src/test-foundations.mjs` | 1791 | `9cbccce9e633c33b02072124025eee1e9547b33eb9dff45560fa56c0aa6b1d8b` | DSP source/test; no SPDX or per-file licence notice found — HOLD |
| `src/test-gain-computer.mjs` | 2024 | `38bdd3b5975beb640ac8dfb92fa4054627b2982e5662d3536d583d52027bcad1` | DSP source/test; no SPDX or per-file licence notice found — HOLD |
| `src/test-lr4.mjs` | 2779 | `35d22252f82fe7895c35a2421ad26b07289f5272f429f30ec37c0c861d3a6a95` | DSP source/test; no SPDX or per-file licence notice found — HOLD |
| `src/test-peak-detector.mjs` | 2548 | `c20bf3c479be6811187eecc9064fc15ee844abae72daf16e4e8310a1a84fce9f` | DSP source/test; no SPDX or per-file licence notice found — HOLD |
| `src/test-peak-rms-combo.mjs` | 2019 | `076254baf06a67b6b8b5de30b8ef5a6a2c53e7fc59bd11fd5710c9df57c45863` | DSP source/test; no SPDX or per-file licence notice found — HOLD |
| `src/test-rbj-biquad.mjs` | 4521 | `d480bb804e669f6d3f0a092447a6675fd39d6120c8ee024c31da6c55ab587ff4` | DSP source/test; no SPDX or per-file licence notice found — HOLD |
| `src/test-rms-detector.mjs` | 1926 | `11351bff40d1a832e264ce7ebd602e8f8a6f1e715ee774cf3611bbec7dbdfb87` | DSP source/test; no SPDX or per-file licence notice found — HOLD |
| `src/test-svf.mjs` | 2326 | `17ba09e9494034ebd8f5964fd8380cb473871188b1c3fe9bf963d26eb6b1eef2` | DSP source/test; no SPDX or per-file licence notice found — HOLD |
| `src/test-tau-coefficient.mjs` | 2221 | `87bb32c99148f12056c5e89f23e17a9f910facd6c803761734a7237ebaea98ff` | DSP source/test; no SPDX or per-file licence notice found — HOLD |
| `text 2.txt` | 31112 | `25bd1bb15b6422568ebb916d68dd00f5e055fcf78647586413bc2ed5d02dacce` | Project document/application artifact; no per-file licence found — HOLD |
| `text 3.txt` | 14731 | `802c025e9381cb3348e96af106180fe6d4e4c83f23611fdc43a04821e36712ee` | Project document/application artifact; no per-file licence found — HOLD |
| `text 4.txt` | 14778 | `8ed51946c3cf1a9c5a022071b826ea3dd28b4e0f84556839a5a943733c9817d4` | Project document/application artifact; no per-file licence found — HOLD |
| `text 5.txt` | 14778 | `8ed51946c3cf1a9c5a022071b826ea3dd28b4e0f84556839a5a943733c9817d4` | Project document/application artifact; no per-file licence found — HOLD |
| `text 6.txt` | 7010 | `7365f6b8a37dae4aab754719f2af553b3c0c4a9bd130aabad1deffcb711ffb43` | Project document/application artifact; no per-file licence found — HOLD |
| `text 7.txt` | 865 | `6a813865374ad052bf04c278c89f3ded81fcfcf7e2ff434c0a843122d8221d7c` | Project document/application artifact; no per-file licence found — HOLD |
| `text 8.txt` | 4337 | `0eeb3c5150375a191794408bb4c60998ee63dcb6c6a2ca654af92bda698c33cb` | Project document/application artifact; no per-file licence found — HOLD |
| `text 9.txt` | 26725 | `8fedacb3b78df8aaab8621ba8a4e068a233554b7889ce105c9d1c9bd353058ce` | Project document/application artifact; no per-file licence found — HOLD |
| `text.txt` | 99832 | `d9eefc4e0b5c94fdb27c362fa3f689739241a453afe349c09bd26454a7ae3459` | Project document/application artifact; no per-file licence found — HOLD |
| `universal_ai_daw_deepmind_audio_research_blueprint.md` | 12987 | `6f67c0698951c77ef7b75fa472dc185026b0fd99ac31e884336102ea0747546b` | Research document citing datasets; no document licence found — HOLD |

## 7. Recommended release policy and actions

### P0 — before any public package
1. Obtain the owner's explicit decision on repository-wide code licensing and confirm that the owner can grant the chosen rights.
2. Create a per-file provenance register with source URL, immutable upstream revision, author/owner, licence identifier and text, modifications, exact file hash, dependencies and redistribution decision.
3. Exclude the skills collection, `.fmx` export, PDF, compiled React artifacts, Meta-wrapped artifact and all other unknown-rights files until cleared.
4. Add a complete third-party notices directory and SPDX-compatible SBOM for any approved package.
5. Separate project-internal logs/state from distributable code; review privacy and personal data before any export.

### P1 — application and source code
6. Obtain ownership confirmation and licence choices for AetherMix Pro, AURORA, all `src/*.mjs` files, tests, and HTML applications.
7. Record external resources, including Google Fonts and all bundled JS/CSS libraries. Pin versions and preserve licence texts.
8. Inspect the PDF pages and decompress the `.fmx` HTML/WASM payload in a safe isolated environment. Do not execute either artifact during inspection.
9. Resolve exact upstream revisions and licences for every included Matt Pocock / HumanLayer skill file.

### P2 — release automation
10. Add a fail-closed allowlist-based packager: unknown licence, missing provenance, missing source bytes, hash mismatch or unapproved third-party dependency must stop the build.
11. Generate both a self-contained HTML and split package from the same manifest; verify round-trip bytes and raw SHA-256 values.
12. Run dependency, secret, malware, CSP, offline, desktop and iOS checks against the final generated artifact, not only the source modules.

## 8. Ambiguity and risk register

| ID | Open question / risk | Priority | Required evidence |
|---|---|---|---|
| L1 | Who owns the repository code and which licence is intended? | Critical | Explicit owner confirmation and licence grant |
| L2 | What are the exact upstream revisions/licences for 38 skill files? | Critical | Per-file immutable source + licence text |
| L3 | Who created the `.fmx` HTML/WASM and what terms apply? | Critical | Source project, exporter terms, payload SBOM |
| L4 | Who authored the Google Docs PDF and can it be redistributed? | High | Original document and rights confirmation |
| L5 | What dependencies are bundled in React/Gemini/Meta artifacts? | High | Build source, dependency manifest and notices |
| L6 | Are AetherMix and AURORA original owned code or adapted imports? | High | Author confirmation, source history, dependency list |
| L7 | Are all third-party notices retained in bundled Tailwind CSS? | High | Exact MIT notice and dependency inventory |
| L8 | Are any research datasets actually included? | Medium | File-level asset inventory; current tree found no datasets |
| L9 | Can all external fonts/resources work offline and be redistributed? | Medium | Font/source licences and package test |
| L10 | Are exact duplicate files intentionally retained as historical variants? | Low | Owner intent; no deletion is proposed |

## 9. Cross-workstream governance observations

- PR #14 remains backlog-only; this report does not authorize implementation of the offline packager.
- PR #5, #13, #22, #23 and #27 remain open and unmerged at the time of this audit. Their historical baselines are older than current main and must be reconciled before integration.
- The latest main update is attributed in `STATE.md` to Grok-4.7 and adds Tau/Ballistics work. Searches of current open issues and lock refs did not find a matching task claim for those two new source/test additions. This is a governance gap to reconcile, not a reason to alter those files in this licence audit.
- Current `STATE.md` says “Hash lock: pending ledger update”. Current `ledger.jsonl` contains two records (steps 24 and 26). The proposed recovery of earlier ledger history in PR #23 remains unmerged; do not treat the current ledger as a complete recovered history.
- Main is not protected against direct pushes in the inspected branch metadata. No changes to branch protection were made.

## 10. Scope, evidence and limitations

- No source, application, document, PDF, plugin export, licence file or ledger was changed.
- No Dropbox content was accessed or changed.
- No external upstream licence was independently verified in this repository-only pass.
- No raw SHA-256 digests were calculated; the table uses Git blob object IDs and exact Git tree sizes.
- No legal conclusion is made. This is a conservative engineering release-gate inventory.
- The PDF page content and compressed `.fmx` payload remain uninspected.
- The inventory report itself is the only intended output of claim #28.
