# SASA APK PLAYER — Cloud Host

This folder contains the self-hosted Android runtime. GitHub Pages serves only the web interface; Android itself must run on a Linux server with hardware virtualization.

## Requirements

- Ubuntu 22.04/24.04 x86-64 server with Docker Compose.
- /dev/kvm available and readable by Docker.
- A public HTTPS URL for the site/API and WebRTC signaling.
- Public network reachability for the emulator's WebRTC media path (TCP 8554 is published by this compose file; verify ICE candidates and firewall rules).
- Nested virtualization enabled if the server is a cloud VM. Not every low-cost VM supports it.

## Install

1. Copy this folder to an Ubuntu server.
2. Install Docker Engine + Docker Compose, Android platform-tools (adb), and an HTTPS reverse proxy/tunnel such as Cloudflare Tunnel.
3. Check KVM: test -e /dev/kvm && ls -l /dev/kvm
4. Create an ADB key on the server: adb keygen ./adbkey
5. Copy .env.example to .env and set APP_ACCESS_TOKEN, PUBLIC_URL, and CORS_ORIGINS.
6. In the same shell, export the private key for Docker Compose: export ADBKEY="$(cat ./adbkey)". Keep the key file private and never commit it.
7. Start the stack from this shell: docker compose up -d --build
8. Route your public HTTPS hostname to http://127.0.0.1:8080 using your HTTPS tunnel/reverse proxy. Keep ADB port 5555 private.
9. In SASA APK PLAYER, open Settings and enter the same PUBLIC_URL and APP_ACCESS_TOKEN.

## What the stack does

- Google Android Emulator container runs Android with KVM acceleration.
- Google's Python WebRTC gateway reads the emulator discovery file from a shared Docker volume.
- The API checks ADB and gateway health, accepts APK uploads up to 500 MB, installs with ADB, attempts to launch the package, and deletes the temporary APK after installation.
- Nginx protects WebRTC gateway REST/WebSocket signaling with the bearer token.

## Important limitations

- This is a self-hosted single-emulator setup, not a free hosted Android service. Hosting, bandwidth, and storage may cost money.
- A cloud VM without nested virtualization/KVM will not run this emulator container. GitHub Pages and ordinary GitHub Actions runners cannot host the always-on emulator.
- WebRTC media connectivity depends on public ICE reachability and firewall/NAT configuration. A successful HTTP health check alone does not prove that video will stream; verify an actual browser session.
- Do not commit .env, ADB private keys, APKs, or access tokens to GitHub.
- Only upload APKs you own or are authorized to test. This stack is intended for private single-user use, not public multi-user access.
