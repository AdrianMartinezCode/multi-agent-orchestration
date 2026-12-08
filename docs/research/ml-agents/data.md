# Data generation and curation for a book-heading classifier: desk research notes

Date: 2026-12-08. Task: a classifier labels candidate heading blocks (chapter start / part start / front-back matter / not a unit) from layout features. Labels come from three programmatic sources: (a) Standard Ebooks / Gutenberg markup rendered to PDF in many templates, (b) real PDFs whose bookmarks agree with headings, (c) a synthetic generator. 22 hand-labelled books are the test set.

How each source was read. "Read" means the full text was fetched: the ar5iv HTML version, the arXiv HTML version, or the PDF downloaded and extracted locally with pypdf. For the long ar5iv pages (Snorkel, Confident Learning, Card et al.), the WebFetch reader covered about the first 100k characters. That includes the method and results sections but leaves out some appendices. No source below was taken from a search snippet only. The exception is Shumailov 2024 (Nature paywall redirect). For that one I read the arXiv preprint (2305.17493), which is the same work, rather than the Nature version.

---

## 1. Weak supervision and label noise

### 1.1 Snorkel: rapid training data creation with weak supervision (Ratner et al., VLDB 2017)
URL: https://ar5iv.labs.arxiv.org/html/1711.10160 (arXiv 1711.10160). Read.

Findings:
- Labeling functions (LFs) return a label or **abstain**. Task setups used 11 to 33 LFs (Chem 16, EHR 24, CDR 33, Spouses 11, Radiology 18). Crowd used 102, one per worker.
- The generative label model learns LF accuracies and correlations without ground truth. Compared with an unweighted vote it improved the end model by an average of **5.81%** (+0.5 to +5.5 per task).
- Label density decides whether a label model is worth it. At low density the advantage over majority vote is bounded (O(d̄²)). At high density majority vote converges to optimal. **The medium-density regime benefits most.** The optimizer picked majority vote for Chem (density 1.2, estimated advantage 0.3%). Its advantage estimate was within 2.16 points of the truth.
- Correlated LFs break the independence assumption. In one example, 5 perfectly correlated 50%-accurate LFs plus 5 independent 99% LFs led the naive model to estimate the correlated ones at 100% and the good ones at 50%. Structure learning recovered 60 to 70% of the correlation benefit.
- The discriminative end model generalises beyond the LFs. On relation extraction it raised recall by 43.15% over the label model. It came within 2.11 F1 of hand-labelled training (3.60% average gap across tasks).
- User study: Snorkel users reached 30.4 F1 against 20.9 F1 for 7 hours of hand labelling (+45.5%) after 2.5 hours of LF writing. Variance across people was large, from 12.0 to 48.7 F1.
- The dev and test sets "can be orders of magnitude smaller" than training, but they must be hand-labelled.

Rules for us:
1. Treat each label source (markup, bookmark agreement, generator, heuristics such as "font size > body + 2pt and on a new page") as an LF that **may abstain**. Store per-block votes, not only a final label.
2. Measure **coverage, overlap, conflict and per-source accuracy against a small hand-labelled dev set** (not the 22 test books) before choosing majority vote or a label model. If density is low or very high, majority vote is fine.
3. Find correlated sources and deduplicate them. Rendering the same Standard Ebooks book in 10 templates gives 10 correlated "votes", not 10 independent ones.
4. Expect the end model to beat the LFs, especially on recall. That only shows up if evaluation uses independent human labels.
5. Results vary a lot with whoever writes the LFs. Review LFs as code.

### 1.2 Confident Learning: estimating uncertainty in dataset labels (Northcutt, Jiang, Chuang, JAIR 2021)
URL: https://ar5iv.labs.arxiv.org/html/1911.00068. Read.

Findings:
- Inputs are **out-of-sample** predicted probabilities (k-fold cross-validation; the paper uses **k=4**) plus the noisy labels. No true labels are needed.
- Per-class threshold t_j is the mean self-confidence of the examples labelled j. The confident joint counts examples labelled i whose p(j) ≥ t_j. Off-diagonal cells are likely errors. Rank them by normalized margin.
- Pruning variants: prune by class, prune by noise rate, both, or the off-diagonals of the confident joint (the default).
- CIFAR-10 results: at 40% noise and 60% sparsity, 86.9% against 57.3% for the baseline. At 20% noise, 91.1% against 78.4%. Gains shrink near 70% noise. Error-finding precision was about 84 to 90%, recall 86 to 91%.
- On ImageNet, of 500 flagged items checked, **58%** were true errors, multi-label cases or ontology problems (for example a duplicated class). Off-diagonals also expose **taxonomy problems**, not only mislabels.
- The method assumes class-conditional noise: the flip probability depends on the class, not on the instance.

Rules for us:
1. After generating labels, train a cheap model with **4-fold (or 5-fold) out-of-sample probabilities**. Run confident learning (cleanlab) to rank suspected label errors per source and per template. **Split folds by book**, or the probabilities leak.
2. **Review the top-ranked flags by hand before deleting anything.** Many flags are ambiguous or ontology cases. In our case that would be "Prologue": chapter or front matter?
3. Read the confident joint as a taxonomy check. If chapter-start and part-start are often confused, tighten the definitions in the label guide.
4. Our noise is **not** class-conditional. It is template- and source-dependent: a bookmark-derived label fails on books whose bookmarks are per page. So run CL **per source** and look at error rate per source and per template.

### 1.3 Pervasive label errors in test sets destabilize ML benchmarks (Northcutt, Athalye, Mueller, NeurIPS Datasets 2021)
URL: https://ar5iv.labs.arxiv.org/html/2103.14749. Read.

Findings:
- **At least 3.3%** average label error across 10 test sets. ImageNet val: 2,916 errors (about 6%). QuickDraw: 10.12%.
- Validation: CL flags were shown to **5 MTurk workers**. An item counted as an error when fewer than 3 of 5 agreed with the given label. About **51%** of flags were confirmed. Flagged items were about 2.6 times as likely to be wrong as unflagged ones.
- **Model ranking flips.** On corrected labels, ResNet-18 beats ResNet-50 once the prevalence of originally mislabelled test examples rises by about 6% (from about 2.9% to about 9%). VGG-11 beats VGG-19 at about +5%. High-capacity models fit the noise.
- The authors' recommendations: correct the test set, spend more of the annotation budget on test labels than on training labels, and benchmark on corrected labels.

Rules for us:
1. The 22 hand-labelled books **are the benchmark**. Run a CL-style audit on them too: flag disagreements between the model and the gold label, then have a **second, independent annotator** adjudicate. Budget for this.
2. Never pick models with the noisy programmatic labels as the "test". Use them for training and diagnostics only.
3. If the programmatic labels are noisy (say over 5% error), prefer lower-capacity models and simpler feature sets, and keep comparing them on the clean gold set.

---

## 2. Synthetic data and domain randomization

### 2.1 Domain randomization for transferring deep neural networks from simulation to the real world (Tobin et al., IROS 2017)
URL: https://ar5iv.labs.arxiv.org/html/1703.06907. Read.

Findings:
- They randomized distractors (0 to 10), positions, textures (random RGB, gradient, checker), camera pose (within 10×5×10 cm, ±0.1 rad, field of view ±5%), lights, and noise.
- Real-world localization reached about **1.5 cm** with no real training images, and 38 of 40 grasps succeeded.
- **Texture diversity matters more than sample count.** With 10k images, accuracy degraded below **1,000 unique textures**. With 1,000 textures, 1k images did about as well as 10k.
- Ablation at 20k images, real-image error in cm (object only / distractors / occlusion): full method 1.3/1.8/2.4. **No distractors: 1.5/7.2/7.4**, the biggest loss. No camera randomization: 2.0/2.4/2.9. No noise: about the same as full.
- Sim error of 0.3 to 0.5 cm against real error of about 1.5 cm shows overfitting to the simulator.
- Pretraining matters only at low data volumes.

Rules for us:
1. Randomize the **nuisance factors** a real book varies on: fonts, sizes, weights, small caps, drop caps, centred or left alignment, ornaments, numbering styles (I / 1 / One / "Chapter the First"), page breaks, running heads, margins, scan noise and OCR artefacts. Count **distinct templates**, not pages, as the diversity budget.
2. **Distractors are the critical factor.** The generator must produce realistic non-unit blocks that look like headings: section headings inside chapters, epigraphs, letter headers in epistolary novels, poem titles, table captions, running heads, dates in diaries. Without them, "not a unit" precision will collapse on real books.
3. Ablate generator factors against a real **dev** set, not against synthetic validation. A small synthetic validation error proves nothing.

### 2.2 OCR-free document understanding transformer (Donut) and SynthDoG (Kim et al., ECCV 2022)
URL: https://ar5iv.labs.arxiv.org/html/2111.15664. Read.

Findings:
- SynthDoG renders backgrounds (ImageNet), paper textures, rule-based layout (squared paragraph regions with random sizes and margins), Wikipedia text in Noto fonts, and post-processing (blur, shadow, JPEG).
- Scale: 0.5M synthetic images per language, 2M in total, plus 11M real IIT-CDIP scans with OCR pseudo-labels.
- Synthetic-only pretraining was "enough" for document IE, but **DocVQA needed real images**. The text gives no clean numeric ablation of the amount of synthetic data.

Rules for us:
1. Synthetic data covers **format** skills well but misses real-distribution tasks. Plan on real data (bookmark-agreeing PDFs) for the parts the generator cannot imitate: odd typography, scans, publisher quirks.
2. Pseudo-labels from a tool (their OCR API; our bookmarks) count as weak labels. Record which tool and version produced each one.

### 2.3 Synthetic Document Generator for Annotation-free Layout Recognition (Raman, Shah, Veloso, Pattern Recognition 2022)
URL: https://ar5iv.labs.arxiv.org/html/2111.06016. Read.

Findings:
- A Bayesian-network generator with stochastic templates (hyperparameters shared within a domain) was trained on 10k synthetic documents. Gains plateau beyond that point.
- **Synthetic-only training trails real by about 3.6 to 3.7 F1 on average.** **Section headings had the largest gap (4.6 to 5.8 F1)**. Figures had the smallest gap (0.5 to 2.7).
- Mixing **real + 10k synthetic** gave 46.5 against 45.2 for real only (+1.3 F1). A naive-layout synthetic baseline added only +0.2.
- Error analysis: **section headings without clear spacing**, block diagrams labelled as figures, text blocks labelled as figures.
- The evaluation is on scientific papers, a homogeneous domain. The authors admit that is why the results look close.

Rules for us:
1. Headings are exactly the class where synthetic data transfers worst. Do not expect a generator to replace real books. Use it to **cover rare cases** (part starts, unusual numbering) and **mix it with real data**.
2. Generator quality matters. Realistic, structure-aware generation beat naive placement (+1.3 against +0.2).
3. Report the **sim-to-real gap per class** on real dev data.

### 2.4 DocLayout-YOLO and DocSynth-300K (Zhao et al., 2024)
URL: https://arxiv.org/html/2410.12628. Read.

Findings:
- Synthetic pages come from bin-packing 74 element categories seeded from about 2,800 real M6Doc pages. Rare categories (<100 elements) were augmented.
- The best recipe was **pretraining on 300K synthetic pages, then fine-tuning on real**: +1.2 mAP on D4LA and +2.6 on DocLayNet. Gains rise steadily to 100K pages, fluctuate around 200K, and peak at 300K.
- Random layouts gave the smallest gain. More realistic layouts (alignment 0.0009, density 0.645) did best. Diffusion-generated layouts were competitive on Textbook. **Diversity plus realism** beats either one alone, though this is not cleanly ablated.

Rules for us:
1. Use a two-stage recipe: **pretrain on synthetic and rendered data, then fine-tune on real** (bookmark-agreeing PDFs). Or mix them with a tuned ratio. Choose between the two on the dev set.
2. Measure layout realism statistics (alignment, density, heading-size ratio, whitespace before a heading) for synthetic against real pages, and reject generator configs that drift away from real ones.

### 2.5 DocLayNet: a large human-annotated dataset for document layout segmentation (Pfitzmann et al., KDD 2022)
URL: https://ar5iv.labs.arxiv.org/html/2206.01062. Read. (Covers both sim-to-real and curation.)

Findings:
- **Cross-template collapse.** A PubLayNet-trained model scores 93 mAP in-domain, **30 on DocLayNet**, and 34 on DocBank. A DocLayNet-trained model, with more layout diversity, drops less: 78 in-domain, then 59 and 47.
- **A page-level random split inflated mAP by about 10 points** (72 to 84) compared with a document-level split.
- Inter-annotator agreement (mAP between annotators on triple-annotated pages) was 82 to 83% overall. **Title: 60 to 72%** (the lowest). Page-footer: 93 to 94%. Annotators could not see each other's work.
- 8 of 40 annotators failed qualification. Training ran on 974 reference pages. The guideline is over 100 pages long, with explicit rules for borderline cases (for example, a bold run-in phrase is not a section header unless it stands alone on its line).
- The learning curve **flattens at about 80% of the data** (within ±1% error bars over 5 runs). More gains come from consistency and diversity, not volume.

Rules for us:
1. **Split by book, and also by template/publisher/edition**, never by page or block. The same text rendered in another template counts as the same book for leakage purposes.
2. Diversity across templates and publishers beats raw volume. Track template count and publisher count.
3. Expect human agreement on "title-like" boundaries to be the weakest point. Write explicit rules for borderline cases: Prologue/Epilogue, "Book I" against "Part I", untitled numbered chapters, letters, Introduction (front matter or chapter?).
4. Measure IAA on a doubly annotated subset and treat it as the **ceiling** for model F1.

### 2.6 AI models collapse when trained on recursively generated data (Shumailov et al., Nature 2024)
URL: https://ar5iv.labs.arxiv.org/html/2305.17493 (preprint of the Nature paper; nature.com redirected to a login page). Read.

Findings:
- Training recursively on model output loses the **tails** first (early collapse), then converges to a low-variance blend of modes (late collapse). Sampling error alone causes it.
- OPT-125m: with no original data, perplexity rose from about 20 to about 28 over generations. **Keeping 10% of the original data gave only minor degradation.**
- Recommendations: keep access to real data and track provenance.

Rules for us (only partly relevant; we do not train generatively on our own output):
1. **Never feed model-predicted labels back in as training labels** (self-training on real books) without provenance tags and a real-labelled anchor set. Errors on rare classes (part starts) will compound.
2. Keep every example's **provenance** (source, generator version, template, LF votes) so synthetic or model-derived examples can be filtered out later.
3. If a model of real layouts drives the generator (for example, fitted template parameters), refit it from real data each time, never from earlier synthetic output.

---

## 3. Data-centric documentation and validation

### 3.1 Datasheets for Datasets (Gebru et al., CACM 2021)
URL: https://ar5iv.labs.arxiv.org/html/1803.09010. Read.

Sections: Motivation, Composition, Collection process, Preprocessing/cleaning/labeling, Uses, Distribution, Maintenance.

Questions most relevant here:
- Is there a label per instance, and how was it obtained (observed, derived, inferred), and was it validated?
- Are there errors, noise, redundancies or duplicates?
- Are relationships between instances explicit? For us: blocks belong to pages, pages to books, and books to works with several editions.
- What are the recommended splits, and why?
- Was the raw data kept alongside the processed data? Is the preprocessing software available?
- Is the dataset a sample? Is it representative?
- Will it be updated to fix label errors? Are versions kept?

Rules:
1. Every dataset build ships a datasheet. Keep raw inputs (EPUB, PDF, bookmarks) next to the derived labels. Version the build-script and generator commit.
2. Write the split rationale down: by work, not by edition or render.

### 3.2 Data Cards: purposeful and transparent dataset documentation (Pushkarna et al., FAccT 2022)
URL: https://ar5iv.labs.arxiv.org/html/2204.01075. Read.

Findings:
- 22 cards over 24 months across 12 teams. Objectives: consistent, comprehensive, intelligible, concise, explainable, and stating uncertainty.
- OFTEn framework: Origins, Factuals, Transformations, Experience, N=1 (typical and outlier examples, and examples that produce errors).
- Lessons: copied ("forked") cards propagated errors. "N/A" was overused, so require a reason. **Automate the statistics; keep rationales human-written.** One audit found about 40% "unknown" labels and about 30% of boxes under 1% of the image area. Writing the card surfaced real data problems.
- Reviews used a rubric across 5 dimensions with a 5-level scale and required evidence.

Rules:
1. Generate the "periscope" statistics automatically for every build: counts per class, per source, per template and per book, label-source agreement, unknown/abstain rates, and a duplicate report.
2. Include **N=1 examples**: rendered thumbnails of typical, outlier and known-failure blocks for each class.
3. Never answer "N/A" without a reason.

### 3.3 Data Validation for Machine Learning (Breck, Polyzotis, Roy, Whang, Zinkevich, MLSys 2019)
URL: https://mlsys.org/Conferences/2019/doc/2019/167.pdf. Read (PDF extracted locally).

Findings:
- A **schema** per feature covers type, presence (min fraction), value count, and domain. It is inferred automatically at first, then **curated by hand and version-controlled like code**. Most of more than 700 production pipelines had ≤5 schema edits.
- Every batch is validated against the schema **before training**. In one 30-day window, alerts fired in 1 to 10% of pipelines per anomaly type, and **53 to 100% of fired anomalies were fixed**. Common anomalies: new columns, out-of-domain values, missing columns.
- Drift and skew between batches: **chi-square tests are too sensitive at scale**. Replacing 0.01% of 100M points fired an alert in 7 of 10 trials. Use the **L∞ distance** (largest change in any value's probability) with a readable threshold such as "≤1% per value". It names the culprit value.
- **Fuzz/unit-test training code** with synthetic data generated from the schema. A few hundred examples catch hidden assumptions. More than 70% of pipelines had such a test, and 6% of 80K runs failed.

Rules for us:
1. Define a **feature and label schema**: allowed label values, feature ranges (font size > 0, bbox inside page, page index ≤ page count), required presence, and per-book invariants (at least 1 chapter start, chapter starts monotone in page order, at most 1 unit start per page in most templates). Validate every generated batch and **fail the build** on violations.
2. Compare **class and feature distributions** across sources (rendered, bookmark PDFs, synthetic, gold test) with L∞ and set thresholds. A synthetic set whose not-a-unit share or heading-size distribution differs sharply from real books gets flagged.
3. Fuzz the feature extractor and trainer with schema-generated inputs: empty pages, a single huge font, rotated text.

### 3.4 Deduplicating training data makes language models better (Lee et al., ACL 2022)
URL: https://ar5iv.labs.arxiv.org/html/2107.06499. Read.

Findings:
- Methods: exact substring matching (≥50 tokens), and near-duplicate detection with MinHash on 5-grams at Jaccard ≥0.8 confirmed by edit similarity >0.8.
- Duplicates found: C4 has 3.04% near-duplicate examples. RealNews has 13.63%.
- Train/validation leakage: 4.6% of C4 validation examples and 14.35% of RealNews validation examples had near-duplicates in train. Perplexity on leaked items was about half that on unique items (10.1 against 23.6).
- Recommendations: dedupe, **remove the overlap from train (keep it in test)**, and report results on unique items separately.

Rules for us:
1. Gutenberg and Standard Ebooks hold **many editions of the same work**, and the real-PDF pool may include the same works too. Deduplicate at the **work level** across all sources, using a normalized title/author key plus MinHash over the first N kB of text, Jaccard ≥0.8.
2. **Remove from training any work that appears among the 22 test books**, in any edition or rendering. Also remove series siblings if layout templates are shared (same publisher and series).
3. Report test metrics separately for "template seen in train" and "template unseen" books.

---

## 4. Curation practice

### 4.1 Survey article: inter-coder agreement for computational linguistics (Artstein and Poesio, Computational Linguistics 2008)
URL: https://aclanthology.org/J08-4004.pdf. Read (PDF extracted locally).

Findings:
- Krippendorff's requirements for reliability data: **3 or more coders**, chosen by explicit criteria, **working independently** under a **written coding scheme fixed in advance**. Discussing cases, majority voting, or adding rules mid-way makes the data unusable for measuring reliability. Experts who know the research goal inflate agreement.
- The sample must contain every category, with at least about 5 chance agreements per category.
- Thresholds: α ≥ **0.8** is the usual bar. 0.67 to 0.8 allows only "tentative conclusions". Krippendorff later called 0.8 "a pretty low standard". The authors found only >0.8 gave reasonable quality, but accept that some useful corpora reached about 0.7.
- Use chance-corrected coefficients (K/π or α) rather than percent agreement. Use **α with weights** when categories are not equally distinct.
- Report the number of coders, their independence, whether they used only the manual, the significance, and a **confusion matrix** so disagreements on rare categories are visible.

Rules for us:
1. Freeze a **label guide** before gold labelling. Double-label a subset of gold books (say 5 to 6 of the 22, or every part-start and front/back-matter candidate) **independently**.
2. Report Krippendorff's α per class and the confusion matrix. Target α ≥ 0.8 on chapter start. If part start or front/back matter falls below 0.67, fix the guide rather than the model.
3. Our classes are not equally distinct (a part start is "more like" a chapter start than like not-a-unit), so weighted α is defensible. Say which weights were used.

### 4.2 Practical obstacles to deploying active learning (Lowell, Lipton, Wallace, EMNLP 2019)
URL: https://ar5iv.labs.arxiv.org/html/1807.04801. Read.

Findings:
- Standard active learning beat i.i.d. sampling in only **60.9%** of classification settings, usually by a little. When the acquisition model differed from the final model, it won in only **37.5%**. Results were very sensitive to setup. NER was the exception.

Rules for us:
1. **Do not build the test set with active learning.** The 22 gold books must be drawn by stratified random sampling over eras, publishers, genres and templates, so metrics are unbiased.
2. Active learning or uncertainty sampling is fine for choosing **dev and correction** items (for example, picking which programmatic labels to review by hand), but expect modest gains, and keep part of the dev set i.i.d.

### 4.3 With little power comes great responsibility (Card et al., EMNLP 2020)
URL: https://ar5iv.labs.arxiv.org/html/2010.06595. Read.

Findings:
- Minimum detectable effect at 80% power: WNLI (147 items) about 5.3 points, MRPC (1,725) about 1.6, SST-2 (1,821) about 1.0, QNLI (5,463) about 0.55.
- 500 items, a 2-point gain and 90% agreement give about 25% power. 2,000 items give about 80%.
- 69% of human evaluations used ≤100 items, and they are underpowered.
- **Run a power analysis before evaluation.** Size the test set from the effect you need to detect.

### 4.4 Please, don't forget the difference and the confidence interval (Bestgen, 2022)
URL: https://ar5iv.labs.arxiv.org/html/2205.11134. Read.

Findings:
- Report the **difference between systems plus its 95% CI**, from a paired bootstrap with 1,000 to 5,000 resamples or more (10k in the case studies). Prefer BCa unless n is tiny.
- CI widths on a typical small test set ran from about 6 to 8 accuracy points (full length).

Supporting search results, not read in full: when items cluster within documents, resample **documents** with the items kept together. Recent papers report that cluster bootstrap CIs are 11 to 27% wider than item-level ones, and that item bootstrap overstates the effective n by about 3x.

### 4.5 Our own quick simulation (scratchpad sim.py / sim2.py; illustrative, assumptions stated)
Setup: micro-F1 over chapter starts, about 30 positives per book, per-book recall and precision ~ N(0.92, sd) to model template heterogeneity, and a book-level percentile bootstrap.

| book-level sd | 22 books | 50 | 100 | 200 |
|---|---|---|---|---|
| 0.03 | ±1.3 F1 | ±0.9 | ±0.6 | ±0.4 |
| 0.06 | ±1.8 | ±1.3 | ±0.9 | ±0.6 |
| 0.10 | ±2.8 | ±1.8 | ±1.3 | ±0.9 |

- A rare class (part start; about 50% of books have none and the rest have 2 to 5): **±6.9 F1 at 22 books**, ±4.5 at 50, ±2.9 at 100.
- 22 books where 2 are outliers (F1 about 0.5): ±5.2.

Rules for us:
1. With 22 books, chapter-start F1 is good to about ±1.5 to 3 points. **Part start and front/back matter F1 will be ±5 to 7 points or worse.** Report them with CIs, or as counts of errors per book.
2. Always use a **book-level (cluster) bootstrap** (≥2,000 resamples) and a **paired** one for model comparisons. Never bootstrap blocks or pages.
3. Pick the minimum improvement that matters before evaluation. If it is under the CI half-width, the 22 books cannot decide it: add books (stratified), or compare on a larger silver set as secondary evidence only.
4. Report **per-book scores** and the worst books, since outlier books dominate the interval.

---

## 5. LLMs as annotators and generators

### 5.1 ChatGPT outperforms crowd workers for text-annotation tasks (Gilardi, Alizadeh, Kubli, PNAS 2023)
URL: https://ar5iv.labs.arxiv.org/html/2303.15056. Read.

Findings: zero-shot accuracy was about 25 points above MTurk on average, but by task only 59 to 83% for relevance. Intercoder agreement was 97% at temperature 0.2 and 91% at temperature 1, against 79% for trained annotators. Cost was under $0.003 per item. Accuracy was low (59%) on a newer sample that needed context. Only one model was tested.

Caution: **high self-agreement is not accuracy.** An LLM agrees with itself 97% of the time while being right 59 to 83% of the time.

### 5.2 Automated annotation with generative AI requires validation (Pangakis, Wolken, Fasching, 2023)
URL: https://ar5iv.labs.arxiv.org/html/2306.00176. Read.

Findings:
- GPT-4 across 27 tasks: median F1 **0.707**, range **0.059 to 0.969**. 9 of 27 tasks had precision or recall below 0.5. Even within one dataset, F1 differed by 0.55 between tasks.
- Workflow: write a codebook. Have **at least 2 experts label 250 to 1,250 items** (more for classes under 1%). Iterate the prompt on a dev split. **Judge on a held-out human split.** Re-scoring the dev split after edits is not a fair estimate.
- Low-consistency items (7 samples at temperature 0.6) were 19 points less accurate. Use them to route items to humans.
- Revalidate after every model update.

### 5.3 LLMs instead of human judges? JUDGE-BENCH (Bavaresco et al., 2024/2025)
URL: https://ar5iv.labs.arxiv.org/html/2406.18403. Read.

Findings: across 20 datasets and 11 LLMs, agreement with humans was modest: Cohen's κ 0.10 to 0.28 (categorical) and Spearman ρ 0.30 to 0.50 (graded). Variance across tasks was large. Agreement was worse on machine-generated text. Chain-of-thought and few-shot prompting did not reliably help. Validate per task against humans.

### 5.4 LLM evaluators recognize and favor their own generations (Panickssery, Bowman, Feng, NeurIPS 2024)
URL: https://ar5iv.labs.arxiv.org/html/2404.13076. Read.

Findings: GPT-4 recognizes its own outputs with 73.5% accuracy, and over 90% after fine-tuning on 500 examples. Self-recognition correlates linearly with self-preference. Ordering bias is large: preferences flip 25 to 89% of the time when options are swapped.

Rules for us:
1. An LLM may **propose** labels for ambiguous blocks (front/back matter typing, "is this an epigraph or a chapter title?"). That counts as **one more LF**, with its own measured accuracy on the dev set, never as gold.
2. **No LLM labels in the 22-book test set.** No LLM as the grader of the generator's or its own labels. If an LLM helps review, use a different model family from the one that generated, randomize option order, and spot-check it against humans.
3. Revalidate LLM-LF accuracy whenever the model version changes, and pin model versions in provenance.
4. Use LLM self-inconsistency (sampled several times) to **route** items to human review.

---

## 6. Synthesis

### 6.1 Data generator role: what it does and what it outputs
Job: produce **training** data with labels and provenance, as fast and as diverse as possible. It never touches the test books.

It does:
- Renders Standard Ebooks / Gutenberg works through N templates. Template parameters are randomized over the nuisance factors (fonts, sizes, alignment, numbering style, ornaments, breaks, running heads, noise). Templates count as the diversity unit (Tobin: texture count mattered more than image count).
- Generates **hard distractors** for not-a-unit: in-chapter section heads, epigraphs, letter headers, poem titles, running heads, captions (Tobin: removing distractors cost the most).
- Extracts bookmark-agreeing real PDFs. It keeps the bookmark, the heading match score, and the agreement rule as separate LF votes.
- Runs the synthetic generator with layout statistics fitted to real books (Raman, DocLayout-YOLO: realistic structure beats random placement).
- Emits **per-block LF votes, with abstain**, not only the final label (Snorkel).

Outputs, per build:
- A `blocks` table: block id, book/work/edition/template/publisher ids, page, features, and the label from each source (or abstain).
- A `provenance` record: source, generator commit, template id, render engine version, any LLM model version and prompt hash.
- A label model or majority-vote output with a confidence value.
- A generator config, and an **auto-generated data card** with the statistics (counts per class, source and template; coverage, overlap and conflict per LF).

### 6.2 Data curator/validator role: what it does and what it outputs
Job: decide whether a build may be trained on, and **own the gold set and the evaluation**. It must be independent of the generator.

It does:
- **Owns the label guide** (frozen before gold labelling) and the 22-book gold set: stratified random selection, two independent annotators on a subset, α per class, adjudication.
- Runs **schema validation** on every build (Breck): label domain, feature ranges, presence, per-book invariants.
- Runs **distribution checks** (L∞) between each source and the real dev distribution, by class prior and by key features.
- Runs **work-level deduplication** and **leakage checks** against the test and dev books (Lee; DocLayNet's page-split inflation of about 10 points).
- Runs **confident learning** per source and per template with book-grouped out-of-sample probabilities. It samples the top flags for human review and records the error rate per source (Northcutt).
- Measures each LF's accuracy, coverage and conflicts on a **hand-labelled dev set** distinct from test, and decides between majority vote and a label model.
- Evaluates with a **book-level paired bootstrap**, per class, per book, and split into seen against unseen templates.

Outputs:
- A **go/no-go report** for each build: pass/fail for every mandatory check, plus numbers.
- A **datasheet / data card** with the human-written sections: split rationale, known limitations, label definitions, N=1 examples.
- Estimated label noise per source, and the flag lists with adjudications.
- The **evaluation report**: metrics with 95% CIs, per-book table, worst books, confusion matrix, IAA ceiling.

### 6.3 Mandatory checks before any training run (block the run if one fails)
1. **Split integrity.** Splits are by work, with every edition and rendering of a work in one split. No test or dev work (or same-series sibling with a shared template) appears in training. Near-duplicate check: title/author key plus MinHash Jaccard ≥0.8.
2. **Schema validation** passes. Labels are in the allowed set, features are in range, required fields are present, and per-book invariants hold (at least 1 chapter start, monotone order).
3. **Provenance complete.** Every example has its source, generator commit, template id and LF votes. Builds are reproducible from config plus commit.
4. **LF report.** Coverage, overlap, conflict and accuracy are known for each source on the dev set. Sources below an agreed accuracy (say 0.9 on chapter start) are dropped or down-weighted.
5. **Label-noise audit.** Confident learning flags are sampled (for example, the top 100 per source) and checked by hand. The estimated error rate per source is recorded. If a source is above about 5%, fix the source before training.
6. **Distribution check.** L∞ class-prior and key-feature drift between training sources and the real dev set stays within thresholds. Synthetic share and template count are recorded.
7. **Gold set frozen.** Test labels are versioned and hashed. Nobody who tunes the model or the generator has edited them since freezing.
8. **Power check.** The planned decision threshold (the improvement that matters) is larger than the expected bootstrap CI half-width at 22 books. Otherwise the decision is declared out of reach of the test set.

### 6.4 Roles the evidence says to separate
- **The label generator does not grade.** The person or agent who writes the LFs or the generator does not own the gold labels or the evaluation. Evidence: Pangakis (re-scoring dev data after edits is not a fair estimate), Panickssery (self-preference), Artstein and Poesio (independence requirement; experts who know the goal inflate agreement).
- **Gold annotators are independent of each other** during the reliability phase: no discussion, adjudication only afterwards (Krippendorff, via Artstein and Poesio; DocLayNet's blind annotation).
- **The test-set owner is separate from the model tuner.** The tuner sees only the dev set. The test set is run rarely, by the curator, who reports with CIs (Northcutt: noisy test sets flip rankings; Card: power).
- **An LLM, if used, is a labeler, never a judge of its own family's output.** A different model family or a human checks it (Panickssery, Bavaresco).
- **The schema/validator owner** can be the curator, but the schema is version-controlled and reviewed like code (Breck), so the generator cannot loosen it silently.

Suggested structure, three roles: **generator** (builds training data plus provenance), **curator/validator** (owns the guide, the gold set, the validation gates and the evaluation), and **annotators** (at least 2, independent, labelling gold under the frozen guide). The model trainer is a fourth role and sees only training and dev data.

---

## Source list
1. Ratner et al. 2017, Snorkel (VLDB). https://ar5iv.labs.arxiv.org/html/1711.10160. Read.
2. Northcutt, Jiang, Chuang 2021, Confident Learning (JAIR). https://ar5iv.labs.arxiv.org/html/1911.00068. Read.
3. Northcutt, Athalye, Mueller 2021, Pervasive label errors in test sets. https://ar5iv.labs.arxiv.org/html/2103.14749. Read.
4. Tobin et al. 2017, Domain randomization. https://ar5iv.labs.arxiv.org/html/1703.06907. Read.
5. Kim et al. 2022, Donut / SynthDoG. https://ar5iv.labs.arxiv.org/html/2111.15664. Read.
6. Raman, Shah, Veloso 2022, Synthetic Document Generator for annotation-free layout recognition. https://ar5iv.labs.arxiv.org/html/2111.06016. Read.
7. Zhao et al. 2024, DocLayout-YOLO / DocSynth-300K. https://arxiv.org/html/2410.12628. Read.
8. Pfitzmann et al. 2022, DocLayNet. https://ar5iv.labs.arxiv.org/html/2206.01062. Read.
9. Shumailov et al. 2024, model collapse (Nature; preprint read). https://ar5iv.labs.arxiv.org/html/2305.17493. Read.
10. Gebru et al., Datasheets for Datasets. https://ar5iv.labs.arxiv.org/html/1803.09010. Read.
11. Pushkarna et al. 2022, Data Cards. https://ar5iv.labs.arxiv.org/html/2204.01075. Read.
12. Breck et al. 2019, Data Validation for ML (MLSys). https://mlsys.org/Conferences/2019/doc/2019/167.pdf. Read (local extraction).
13. Lee et al. 2022, Deduplicating training data. https://ar5iv.labs.arxiv.org/html/2107.06499. Read.
14. Artstein and Poesio 2008, Inter-coder agreement for CL. https://aclanthology.org/J08-4004.pdf. Read (local extraction).
15. Lowell, Lipton, Wallace 2019, Practical obstacles to deploying active learning. https://ar5iv.labs.arxiv.org/html/1807.04801. Read.
16. Card et al. 2020, With little power comes great responsibility. https://ar5iv.labs.arxiv.org/html/2010.06595. Read.
17. Bestgen 2022, difference and CI. https://ar5iv.labs.arxiv.org/html/2205.11134. Read.
18. Gilardi et al. 2023, ChatGPT outperforms crowd workers. https://ar5iv.labs.arxiv.org/html/2303.15056. Read.
19. Pangakis et al. 2023, Automated annotation requires validation. https://ar5iv.labs.arxiv.org/html/2306.00176. Read.
20. Bavaresco et al. 2024, JUDGE-BENCH. https://ar5iv.labs.arxiv.org/html/2406.18403. Read.
21. Panickssery, Bowman, Feng 2024, self-preference. https://ar5iv.labs.arxiv.org/html/2404.13076. Read.
22. Cluster bootstrap practice (11 to 27% wider CIs; about 3x overstated n): search results only (arXiv 2609.05949, 2610.10170, 2610.24851). Snippet only, not read.
