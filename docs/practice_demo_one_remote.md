# TA practice demo: one remote, no flight

**A good demo is one live camera picture and one stick movement you can explain.** The audit build is enough. Controller discovery is optional; don't give up a working setup just to show the new table. Skip the emulator, the second remote, and the full bench suite today.

## Before the first flash

The offline kit for this Linux laptop is `~/.local/share/wf22-ta-demo-20261119/`. Each directory contains a pinned PlatformIO project and its matching desktop app. You don't need to switch Git branches, install packages, or join the drone's Wi-Fi on the laptop. In a terminal:

```bash
K="$HOME/.local/share/wf22-ta-demo-20261119"
"$K/audit/app/Drone Radio Console"
```

1. **Rehearse the fallback first.** Choose **Open replay…** and open `replay/recorded-remote-and-camera.dcap` from the kit (Ctrl+L accepts the full path). Look for a camera image and `e2 remote` rows; click a row to inspect its decoded sticks. This is a replay made from separate recordings of one remote and camera, with generated status counters. It is not a synchronized flight or a discovery recording. Click **Disconnect** to leave replay.
2. With props removed, try **Connect ESP32** on the board as it arrived. Note its firmware version. If it works, save a short run with **Record → Stop rec** and check it via **Disconnect → Open replay…**. Keep that file for the TA. If you don't know what firmware is on a working board and can't afford to lose it, **don't flash it**: the pre-audit image is a specific project revision, not a backup of unknown board contents.
3. Set a cutoff: **no new flashes or antenna changes in the last 15 minutes before the TA**. If one attempt plus one cable/boot-mode check doesn't fix a problem, use the last working demo or replay. Don't try to repair the firmware during the practice slot.

## Flash the audit build first

Power off before moving the FTDI or RF connectors. Use external regulated **3.3 V** on the PCB power header, with a common ground between supply, board, and external FTDI. PCB USB-C does not power the board. For a new J1 installation, verify pin 2 is GND with a meter: the nRF module mounts mirrored. Leave the devkit unplugged. Start with the antenna arrangement that worked last time; if already rewired, the horn feeds **U2 and U3 through the splitter**, and only the nRF uses the omni. Keep it fixed when comparing builds.

Quit the app and close all serial monitors before each upload. In the upload terminal set:

```bash
K="$HOME/.local/share/wf22-ta-demo-20261119"
F=/dev/serial/by-id/usb-FTDI_FT232R_USB_UART_A50285BI-if00-port0
ls -l "$F"
```

If the link is missing, use `ls -l /dev/serial/by-id/` to identify the **external FTDI**. Don't guess `/dev/ttyUSB0`. Each command below names both the physical target's build and the adapter; the same adapter moves between headers.

| Step | Power / boot | Run only this upload |
|---|---|---|
| Audit U3 scanner | FTDI on **J3**, hold **SW2** while powering on, then release | `pio run -d "$K/audit" -e pcb_scan -t upload --upload-port "$F"` |
| Audit U2 receiver | Power off, move FTDI to **J2**, hold **SW1** while powering on, then release | `pio run -d "$K/audit" -e pcb_lock -t upload --upload-port "$F"` |

After a successful U2 upload, power-cycle with **neither button held**. Leave FTDI on J2. Start `"$K/audit/app/Drone Radio Console"` and connect. Expect **`drone_console 1.2.0 (rx-only)`**. The scanner build for this pairing is 1.1.0.

**Audit go/no-go (about two minutes).** Power the drone on. Open live video on the **phone** connected to the drone; the console only listens and cannot start streaming. Point the camera at a moving hand so a frozen frame is obvious. Look for a live source, a changing picture, and Wi-Fi packets. Bind your physical remote normally, leave the phone sticks alone, and move just the remote's right stick sideways. Look for `e2 remote` rows; click one to show the roll field. No takeoff or motor test. Record a short segment and stop recording. If the picture and packets are usable, **you have today's demo**. If nRF is silent but video works, keep Wi-Fi live and show the remote from replay. Don't risk the working half.

## Optional: show discovery with the same remote

Only do this after the audit demo works, you've saved a recording, and there is time to restore U2. **Leave U3 alone.** Quit the app. Keep the drone and remote bound and hopping while you power-cycle the console PCB: that makes this a real test of discovery *without* observing a bind.

1. FTDI on **J2**, enter the bootloader with **SW1** as above. Run `pio run -d "$K/discovery" -e pcb_lock -t upload --upload-port "$F"`. Boot normally, start `"$K/discovery/app/Drone Radio Console"`, and connect. Look for **1.3.0**.
2. In **nRF packets → Controller links**, wait for one row. “Controller traffic heard” without a row means a sighting, not a confirmed cycle. **Lock** the row, move the right stick, then **Unlock**. Look for “discovery paused” while locked and “Surveying” after unlock. Wi-Fi video selection should not change. Give discovery about 30 seconds for this rehearsal; that's a demo cutoff, not a performance specification.
3. Tell the TA: “We started listening after binding, learned this link's hop cycle, and chose to follow it. This row identifies an address and hop cycle, not a unique handset.” Don't claim two remotes were tested. Identical signatures would share a row.

## If it breaks

| What you see | Least risky next move |
|---|---|
| Upload won't sync | Quit anything holding the port; check FTDI ground, header and its matching boot button once. If upload is still running, let it finish before removing power. If you can't connect, use replay. |
| Video empty, serial connected | Check the **phone's own picture** first. No phone stream means no video for the console to hear. Try the previously working antenna placement only with power off. No time? Use the saved recording. |
| Discovery is worse than the successful audit run | Reflash **only U2** using the **audit U2** command above; boot normally, quit the discovery app and reopen the audit app. Verify **1.2.0** and the picture before the TA arrives. |
| Audit itself is worse than before | Replay first. If the pre-audit build (`848dc8d`) is the revision you want back and time permits, repeat both flash steps with `"$K/pre-audit"` instead of `"$K/audit"`. Start `"$K/pre-audit/app/Drone Radio Console"`. Expect U2 **1.1.0**, U3 **1.0.0**. |

**At the table:** show live video if available, move one stick and inspect its packet, then stop. If you use **Open replay…**, say “recorded” before showing it. No hardware is required for replay, and replay controls never command the receiver. Save the [full hardware checklist](console_trip.md) for a different session.
