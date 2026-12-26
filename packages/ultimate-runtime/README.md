# C64 Ultimate runtime

This package implements read-only connection checks and machine controls, plus
single-request PRG, CRT and SID uploads using the [Ultimate REST API](https://1541u-documentation.readthedocs.io/en/master/api/api_calls.html).
The caller chooses the address, supplies credentials and obtains confirmation
before a reset. See [device setup](../../bundled-docs/runtime-setup.md#c64-ultimate).

Run `npm test -w @commodore-commander/ultimate-runtime` from the repository
root. Tests use ephemeral loopback ports and require no hardware.

## Optional hardware smoke test

Use a trusted LAN and a device you can safely reset. Save the running
program first. Add the device in Commander and choose **C64 Ultimate:
Test Connection**. Verify that the firmware information appears and that
the machine keeps running. Right-click a known local test PRG and choose
**Run on C64 Ultimate…**. Cancel once and verify the machine is unchanged.
Repeat, confirm the target, then check that the device resets once and
runs the expected program. An accepted upload alone does not prove playback.
