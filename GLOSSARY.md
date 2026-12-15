# Knowsis

Knowsis turns lectures, handouts and past papers into checked, interactive study material for medical students first and other fields later. This glossary fixes the words the code, issues and screens use.

## Language

### Sources and evidence

**Source**:
A file or link a person gives Knowsis to learn from: a lecture handout, a lecture video, a transcript, a past paper, an answer key, a textbook excerpt, an atlas or a gross-lab checklist.
_Avoid_: input, upload, document

**Locator**:
A pointer to one place in a Source: a printed slide number, a PDF page, a timestamp range or a past-paper item id.
_Avoid_: reference, anchor, position

**Past paper**:
A recalled or official exam from earlier years (AC at MDCU), used for active recall with its original wording kept.
_Avoid_: exam bank, question bank

**Item**:
One assessment question with options, answer and explanation, tagged AC (from a past paper, with every year it appeared), Check (written from the lecture where no AC item exists) or Spot (an image-identification station).
_Avoid_: quiz question, MCQ (an Item may have no options)

**Hook**:
A line that ties a topic to a TV episode or a real case, taken only from a curated list that names its source.
_Avoid_: pop-culture reference, story

### Checking

**Claim**:
One atomic factual statement in generated content, carrying at least one Citation.
_Avoid_: fact, statement, bullet

**Citation**:
The link from a Claim to the Locator that supports it.
_Avoid_: source (a Citation points into a Source)

**Verdict**:
A verifier's judgement on one Claim: supported, contradicted, unsupported or uncertain.
_Avoid_: score, result

**Stand-in**:
An uncertain Verdict that no model gave, saved for a Claim the verifier left out though asked twice, or for one that no model of a family other than its writers' could check. Either kind makes a high Flag and counts as not checked; a retry asks for the second kind again.
_Avoid_: placeholder, dummy verdict

**Flag**:
An issue a person must decide on, raised by a rule check, a verifier or the lecture misconception check, with a severity of high, medium or low.
_Avoid_: issue, warning, error

**Review**:
A person's decision on one Flag: approve, edit or reject.
_Avoid_: approval, sign-off

**Publish gate**:
The rule that nothing is published while a high-severity Flag is open.

**Seeded error**:
A mistake a person plants in one Claim of a finished handout, and checks against the lecture's pages, to measure whether the verifier finds it.
_Avoid_: fake error, injected bug

**Scorecard**:
The file an eval run writes: found or missed for each known mistake, the extra Flags, and the models and tokens the run used.
_Avoid_: report (the fact-check report goes out with a handout)

### Making material

**Pillar**:
One of Knowsis's four product areas: Lecture Digested, Peer Tutoring Studio, Handout ProMax and Playground.
_Avoid_: module, feature (a Pillar holds several features)

**Lecture Digested**:
The Pillar that turns a lecture video into captions, chapters, a summary and a quiz; written Lecture Digested™ where it stands as a name (the sidebar, a tile, a heading), plain "Lecture Digested" in running prose. The word "lecture" as a plain noun, a Job's kind "Lecture", the Lecture Format and the Lecture Kit keep their names.
_Avoid_: Lecture AI, the Lecture pillar

**Pipeline**:
The ordered Stages that turn Sources into one kind of Material.
_Avoid_: workflow, chain, agent

**Stage**:
One step of a Pipeline, run by code or by a model, saved when it finishes so a Job can resume.
_Avoid_: step, phase

**Job**:
One run of a Pipeline on one person's Sources.
_Avoid_: task, run (in prose)

**Batch**:
The Jobs queued together from one block of lecture PDFs, one Job per PDF, run one at a time. Each Job keeps its own Flags, Reviews and publish gate. The block's past papers are read once, by its first Job, and the other Jobs use that copy.

**Unit**:
The part of the Material one model answer became, such as a handout's topic plan, topic 2's page or its summary. The Job's log names it for each answer, so the fact-check knows which model families wrote each Claim and the text the Claim was written from.
_Avoid_: chunk, part

**Topic**:
A run of consecutive slides that teaches one idea; it becomes one handout page.
_Avoid_: section, chapter (a Chapter is a lecture timestamp)

**Chapter**:
A titled timestamp in a lecture recording, as YouTube shows it.

**Tape target**:
One to five key words on a handout page that a student covers with GoodNotes tape.
_Avoid_: blank, keyword

**Cloze blank**:
A hidden word in a deck card or study page that the student reveals by tapping.
_Avoid_: tape target (that one is on paper)

**Material**:
What a Pipeline produces: a handout, a deck, lecture notes, a quiz, a fact-check report, a YouTube description, a game, an Anki deck, a case presentation or a spot trainer.
_Avoid_: artifact, output, product

**Engine**:
The fixed code that renders one kind of Material from data, such as the handout template or the ns-peer-tutoring deck. The AI writes its data, never its code.
_Avoid_: template (when meaning the renderer), app

**Workspace**:
The in-browser record of one Playground site: its files, the chat that shaped it and the console errors its preview reported since the coder last looked.
_Avoid_: project, repo (a repo exists only after publishing)

**Specialty profile**:
A data file that adapts Knowsis to one field or school: subject colours, exam labels, language layers and Hook sources.
_Avoid_: theme, config

### AI and running it

**Role**:
What a Pipeline asks a model to do: planner, writer, verifier, transcriber, vision, coder or fast.
_Avoid_: agent (unless it loops with tools), model (a Role is filled by a model)

**Preset**:
A named choice of model for every Role, such as Best quality or Fully local.
_Avoid_: profile, mode

**Automatic**:
The Preset-like choice that fills each Role from a person's Connections, and the transcriber also from the Companion. It runs on one Connection, the main one, and does not mix Connections. The main one is the Connection the person made last (a ChatGPT sign-in that ends usable, or a key or model server that passes its test when saved, or passes it after failing), or picks under Advanced. When that one cannot write, or none was made or picked, it is the ChatGPT sign-in when its plan lists a model that writes, else the first of a Claude, OpenAI, Gemini or OpenRouter key, then the local model server when it lists one. A model a plan or server lists counts only when Knowsis knows it, or its model check saw it write; it is offered after the known ones, one its check saw read a picture before one it saw only write, else in the order the Connection lists them, for the Roles that send text, and for the verifier and vision only once its check saw it name a picture's colours. Only such a model, or one the catalog says reads images, is ever sent a picture. A Role the main Connection has no model for, such as the transcriber when it hears no audio, comes from the other Connections, Claude, then GPT, then Gemini. After a model refuses, as before, a model from another family answers when the Connections offer one. It is on another Connection unless the main one (OpenRouter, or a model server on the computer) has that family itself. The verifier reads images, and is from a family other than the writer's only when the main Connection offers one (OpenRouter and a local model server do), else the writer's own with a plain warning; a warning also says when Knowsis does not know whether the two families differ. A Role nothing offered can fill stays empty and is named. When a Role's model answers in the wrong shape twice, runs out of room or is not found, the request moves to the next model the same Connection offers for that Role, two at most, and the run says so. Each request starts at the Role's own model again, unless the run has left it: it was not found, or failed in two of the run's requests; a model left is asked last, the one that failed in fewer requests first. The verifier never moves to the family of the writer or the planner in use, unless it shares that family already, and when it refuses, the refusal fallback answers only if it is not of that family; otherwise the check stops with the refusal. A move never goes to another Connection by itself, but when the model it moved to refuses, the refusal fallback answers, which may be on another Connection. The Job names the model that answered and counts what every ask cost, a step that got no answer included, and the Stage stops when each model it asked failed. A model a person picks by hand, or a named Preset, is not Automatic, and does not move.
_Avoid_: default preset, auto mode

**Connection**:
A way to reach models: an API key, the ChatGPT sign-in or a local model server.
_Avoid_: provider (a provider can have several Connections), account

**Model check**:
The few tiny questions Knowsis asks each model a Connection lists that the catalog does not know: one word of text, then the colours of four small pictures. It asks when the Connection is made, again when the person chooses Check models, Save and test or Check this model, and first in the next round after a question got no answer in time. What it answered is what Automatic and the gateway trust it with (ADR 0004).
_Avoid_: probe, benchmark

**Companion**:
The optional Python program on a person's computer that fetches video from any source, runs local speech-to-text, renders PDFs and publishes.
_Avoid_: engine, backend, server

**Run mode**:
Knowsis Web (the app at knowsis.vercel.app, keys in the browser) or the Knowsis App (the downloadable version: the Companion on a person's own computer, which serves Knowsis Studio and shows it in a window of its own, ADR 0007; written Knowsis™ App where it stands as a name).
_Avoid_: deployment, edition, Knowsis Local

**Skill Pack**:
The Pipelines packaged as Agent Skills (SKILL.md) for Claude Code, claude.ai, Codex, Gemini CLI and Antigravity.
_Avoid_: plugin, prompt pack

**Lecture Format**:
The JSON file that carries one lecture's transcript, Chapters, summary, glossary, quiz and Flags, so any video player can show them.
_Avoid_: SLF (fine in code identifiers only)
