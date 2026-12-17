---
title: Project #6 Multi-Agent Creative Studio
category: project
tags: [creative studio, #6, project 6, google cloud, gcp, adk, a2a, mcp, critic, needs_revision, cloud run, agent engine, agent runtime, aws, azure, bedrock, foundry, strands, notion, pattern d]
updated: 2026-12-12
---
# Project #6 Multi-Agent Creative Studio

Pattern D · Capstone Notes PDF page 13 · difficulty: Hard.

## The problem
A campaign is a relay race across strategist, copywriter, designer, reviewer and planner; every hand-off is a queue.

## What you build
Six Google ADK agents as cloud services: a Creative Director calls five specialists over A2A; the Critic returns APPROVED or NEEDS_REVISION and the loop re-runs work; the Project Manager syncs to Notion via MCP. Starter code and a codelab are provided; there is no finished reference solution.

## Where to start
Google Cloud with billing enabled before anything else (the trial credit covers it). Three agents running locally with the loop firing, then one deployed and called over A2A. If GCP is not working after your first sitting, switch projects early.

## Pick it if
You are comfortable in a cloud and want A2A/MCP on your CV.

## Beyond the program key
A Google Cloud account with billing. "Agent Engine" is now called "Agent Runtime" on the Gemini Enterprise Agent Platform; both names appear.

## Rubric emphasis
Orchestration 20 · quality gate and loop 20 · A2A 15 · image generation 15 · Skills and MCP 10 · reliability 10 · deploy and code 10. Forty percent is "does the loop work and is it distributed".

## Watch out for
Cloud setup and the critic loop. Billing, APIs and deploy permissions eat evenings, so deploy one agent early. Code reads the Critic's verdict: if the Critic changes the wording of APPROVED / NEEDS_REVISION, the loop breaks (brief section 5.5), so check the format in code and test it with a known-good and a known-bad sample.

## Can I build it on AWS or Azure instead?
Yes, as a bring-your-own variant of #6 (Pattern D), graded as an equivalent — proposed. On AWS: Strands Agents on Bedrock AgentCore Runtime (one per specialist, A2A protocol), Gateway for MCP and web search, Stability on Bedrock for images (Nova Canvas is retired). On Azure: Microsoft Agent Framework on Foundry Hosted Agents (A2A endpoint, single-turn, version header), the Foundry MCP tool, gpt-image-2. Reusable: the prompts, the Skill files, the Critic contract, the loop logic. Adaptor needed: how agents are hosted, called and deployed. All three clouds offer trial subscriptions. See the "Creative Studio on three clouds" page: https://beeisabelm.github.io/creative-studio-three-clouds/
