# 2026-11-23: two remotes, controller discovery

Breadboard ESP32 devkit (CP2102) + nRF24L01+. Remote #1 = original, remote #2 = new;
drone #1 = original, drone #2 = new. Props off throughout. KNOWLEDGE §4 "Two remotes".

Raw sniffer (`firmware/nrf24_sniffer`, `tools/nrf_sniff.py`):
- `nrf_rx_*_034213_breadboard_check`: chip check, nothing on air.
- `nrf_rx_*_034541_bind_remoteB_2cycles`: **remote #1** (mislabeled "B"), bind on ch 40, two power-ons.
- `nrf_rx_*_034749_bind_remoteA_new_2cycles`: empty, run was interrupted before the remote was switched on.
- `nrf_rx_*_035008_bind_remote2_2cycles`: remote #2 bind, two power-ons.
- `nrf_rx_*_035457_bound_both_pairs`: remote #1 + drone #1 and remote #2 + drone #2 bound, 7 hop channels.
- `nrf_rx_*_rate_check_r1_d2_ch*`, `*_rate_close_r1_d2_ch*`: remote #1 bound to drone #2 (drone #1 flat), one channel each, far / ~25 cm.
- `nrf_rx_*_offset_r1_ch*`: neighbouring channels, nothing heard.

Console firmware 1.3.0 survey (`firmware/drone_console` esp32dev, scratch watcher; `P` lines = NRF_PKT
t_us ch flags raw, `S` lines = NRF_SURVEY snapshots). Firmware changed between runs:
- `040001_both_bound`: `0d` accepted, old consecutive-probe survey: no rows.
- `040711_accumulate_both_bound`: edge accumulation: remote #2 found at 19 s.
- `040931_infer4th_both_bound`: + 3-edge inference: remote #2 at 8.7 s; drone #1's battery died at ~21 s.
- `041023_alive_check`: silent.
- `041234_remote1_on_drone2`: remote #1 bound to drone #2, old batteries.
- `041928_replies_r1_d2`: interrupted, nothing bound.
- `042325_newbatt_r1_d2`: remote #1 with new batteries, not yet rebound.
- `042454_newbatt_r1_d2_bound`: remote #1 + drone #2: found [54,61,65,63] at 6 s (reply-evidence build).
- `042756_both_remotes_one_drone`: interrupted during the rebind attempt.
- `042913_beeping_state`: remote #2 stuck binding on ch 40, drone #2 answering there with remote #1's ID;
  the reply-evidence build reported a bogus row [40,61,65,63]. Replayed in `test_nrf_survey.c`.
