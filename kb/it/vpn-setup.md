---
title: VPN setup for remote work
category: it
tags: [vpn, remote, home, network, globalprotect, certificate]
updated: 2026-11-30
---
# VPN setup for remote work

## Supported client
Nimbus Works uses GlobalProtect. Download it from the IT portal (Windows, macOS, Linux .deb/.rpm). Portal address: vpn.nimbusworks.example. Sign in with your Nimbus credentials and approve the MFA prompt.

## Common errors
- **"Certificate invalid"** on macOS: open Keychain Access, delete the expired *Nimbus Root CA* entry, then re-download the client; the installer adds the current root.
- **Connects then drops every 10 minutes**: disable your home router's IPv6 or switch the client to "IPv4 only" in Settings.
- **Cannot reach internal sites but VPN shows connected**: run `nslookup wiki.nimbusworks.example`; if it fails, log out and back in to refresh split-tunnel rules.

## Escalation
If the client will not install, open a ticket with your OS version and the installer log (Help › Collect logs).
