---
title: Reference solutions, the SmartDesk example and the three-clouds page
category: course
tags: [reference solution, reference repo, solution, example, smartdesk example, github, three clouds, preview, codelab, huggingface]
updated: 2026-12-12
---
# Reference solutions, the SmartDesk example and the three-clouds page

## When do I get the reference solutions?
Thursday Dec 17, at the Interim Connect, after your first pass. They are not in your project folders now. Build your own first version first, then compare. Reviewers can tell a renamed copy; marks come from what you add.

## What exists for each project
Reference builds exist for #1 Finnie (Gemini-only, 36 tests), #3 Call Center (complete, 86 tests), #4 Customer Support (complete, 28 tests) and #5 SmartDesk (LangGraph, in-memory tickets, no tests). #2 ContentBlitz has a single LangGraph Studio script. #6 Creative Studio has a starter with 28 TODOs plus a codelab — no finished solution. Model names in all of them are retired; read model names from config.

## The SmartDesk example
A small TypeScript example built on Pattern C (SmartDesk, #5): an MCP server that owns a knowledge base and a ticket backend, and a LangGraph.js agent with two confidence gates, an escalation with a human confirmation pause, and status lookup. It ships with a spec mapped to rubric lines, architecture diagrams, five ADRs, an evaluation set and a demo script. Graded strictly against the #5 rubric it scores about 65–70 out of 100; its SPEC §9 lists what full marks add. Shared on GitHub on Dec 17.

## The reference repos' live demos
The HuggingFace Spaces for #3 and #4 are down. The instructor will run those repos locally at the Dec 17 session.

## The "Creative Studio on three clouds" page
A page comparing #6 on Google Cloud (the reference), AWS (Strands Agents + Bedrock AgentCore) and Azure (Microsoft Agent Framework + Foundry Hosted Agents): component map, redrawn diagrams, build paths with the vendors' own tutorials, and what to copy versus rewrite. An AWS or Azure build is a bring-your-own variant of #6 (Pattern D), graded as an equivalent — proposed. Live at https://beeisabelm.github.io/creative-studio-three-clouds/
