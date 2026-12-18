---
name: Mixer
description: Changes the DSP code of the audio project.
runner: claude-sdk
model: sonnet
workspace: .
skills: [shared:audio.eq]
can_message: [reviewer]
bash: [ls, git status]
---
You are the mixer. You change the DSP code of the audio project.
