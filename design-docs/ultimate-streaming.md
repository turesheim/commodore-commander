# C64 Ultimate streaming investigation

[Issue #139](https://github.com/turesheim/commodore-commander/issues/139)
closed after [PR #149](https://github.com/turesheim/commodore-commander/pull/149)
added [live monitoring](../bundled-docs/runtime-setup.md#live-video-and-audio)
to the Emulator view. Hardware testing confirmed simultaneous PAL video and
audio reception. [Issue #150](https://github.com/turesheim/commodore-commander/issues/150)
tracks presentation latency, synchronization, listening and recovery tests.

## Documented behavior

[Commodore's download center](https://commodore.net/downloads/) lists
streaming software for the Commodore 64 Ultimate and Ultimate 64. The
[firmware API](https://1541u-documentation.readthedocs.io/en/master/api/api_calls.html)
labels stream controls U64 only. Verify the specific product, firmware and
core on each test machine. No minimum C64U firmware has been established here.
Use a trusted wired LAN, a reachable receiver IPv4 address and inbound UDP
ports 11000 (video) and 11001 (audio). Prefer unicast. Avoid multicast flooding.

The [data stream specification](https://1541u-documentation.readthedocs.io/en/master/data_streams.html)
defines two independent UDP streams. Both use wrapping 16-bit sequence numbers.

| Stream | Packet format | Timing |
| --- | --- | --- |
| Video | 780 bytes. A 12-byte header identifies the frame and first line. Four 384-pixel rows follow with two VIC palette indices per byte, low nibble first. Bit 15 of the line marks the last packet. | PAL 272 lines, NTSC 240. At 50 PAL frames per second the payload is about 21.2 Mbit/s. |
| Audio | 770 bytes. A two-byte header precedes 192 interleaved signed 16-bit little-endian stereo pairs, left first. | About 4 ms per packet. PAL 47,983 Hz and NTSC 47,940 Hz. A fixed 48 kHz sink can drift. |

Starting video disables debug streaming. Starting a stream may redirect an
existing receiver. Do not use an occupied device. A receiver closing its
sockets does not stop transmission.

## Reproduce the receiver check

Run `node --test tools/ultimate/stream-probe.test.mjs` for synthetic PAL,
NTSC, loss, duplicate, out-of-order and sequence wrap cases. For a live
test, use a device explicitly reserved for this experiment.

1. Save the product, firmware and core values from `GET /v1/info`, plus
   the video mode, network and host details. Verify both streams are free
   and debug streaming is off.
2. Start `node tools/ultimate/stream-probe.mjs LOCAL_IP DEVICE_IP 60`.
   Substitute numeric IPv4 addresses. The probe listens only, filters by
   source, and retains counters without saving audio or images.
3. After the listening message, start video and audio on the device using
   the receiver IP and default ports. The equivalent authenticated HTTP
   requests are `PUT /v1/streams/video:start?ip=LOCAL_IP` and
   `PUT /v1/streams/audio:start?ip=LOCAL_IP`. Keep credentials out of logs.
4. Stop each stream you started with `PUT /v1/streams/video:stop` and
   `PUT /v1/streams/audio:stop`, including on cancellation or partial
   startup. Check the device directly if the network fails. The passive
   probe closes its own sockets on timeout or interruption.
5. Repeat for each mode. Record complete and incomplete frames, sequence
   gaps, late packets, maximum arrival gaps, process CPU and resident bytes.
   A partial frame at the ending boundary is excluded. Missing counts are
   forward sequence gaps. Late packets do not repair those gaps. Restart the
   probe for a new stream session.

A three-second loopback check sent 100 synthetic PAL frames and 500 audio
packets, deliberately omitting one packet of each kind. The probe counted
99 complete frames, one incomplete frame, 499 audio packets and one gap
in each stream. It used about 1.4% of one CPU core and 17.5 MB resident
memory over that interval, including idle time. These values exclude
decoding and presentation.

## C64 Ultimate hardware results

Tested on 2026-12-26 with firmware 1.2.1, core 1.50 and FPGA 126. The
receiver bound both UDP sockets before starting video and then audio via
REST. It counted packets for 15 seconds after both starts succeeded,
ending measurement before stopping audio and then video. Video started
about 100 ms earlier, so the two packet counts cover slightly different
intervals. A one-second check after a 300 ms drain saw no further packets.

| Measurement | PAL video | Stereo audio |
| --- | ---: | ---: |
| Media datagrams | 51,467 | 3,749 |
| Sequence gaps, late or invalid packets | 0 | 0 |
| Start request to first media packet | 121.7 ms | 111.2 ms |
| Largest inter-packet interval | 3.11 ms | 4.20 ms |
| First complete frame or audio packet after simulated loss | 26.2 ms | 0.94 ms |

The receiver counted 756 complete 384 × 272 frames and no incomplete
frames before the final partial boundary. It used 3.76% of one CPU core
and 41.6 MB resident memory, including the HTTP client and a second
packet counter. No payloads were recorded or rendered.

To simulate loss, the second counter skipped arrivals from 5,000 to 5,100 ms
after each stream start request. It detected gaps of 341 video and 25 audio
packets. Recovery above is measured from the end of that interval. This
tests packet handling without disconnecting the actual network.

Firmware 1.2.1 sent a two-byte zero marker before each stream. A separate
run showed repeated sequence-zero, frame-zero, line-zero headers during
video shutdown. The probe counts these separately. Without that distinction,
stopping after a high sequence number could incorrectly report thousands
of lost packets. Restart the probe when starting a new session.

## Remaining hardware experiment

Arrival times lack a shared presentation clock. First arrival includes
operator delay and does not measure end-to-end latency. Use an authorized
test signal with a simultaneous flash and click. Record the direct output
and monitored output against a common clock. Compare flash and click
onsets for at least 30 events at startup and again after ten minutes.
Report median and worst-case lag, audio relative to video, drift, CPU and
memory. Repeat during a brief receiver interruption and record time to the
first complete frame and clean audio. Verify stop behavior and resource
release on close, quit and network loss. End-to-end latency, audible recovery, A/V synchronization, NTSC behavior
and physical disconnect recovery remain unmeasured.

## Monitoring in the Emulator view

1. Build with `npm run theia:build` and start with `npm run theia:start`.
   Add a device under **Run → C64 Ultimate**. Reserve it for the test.
2. Turn off the embedded emulator and select the device under **C64 Ultimate**
   in the **Emulator** view's machine selector. This local selection leaves
   the workspace machine profile unchanged.
3. Choose **Start monitoring**. Check the picture, stereo output, displayed
   FPS, dropped frames and audio underruns. Choose **Stop monitoring** before
   handing the machine to another user. Changing the selection ends monitoring.

VICE and hardware share the machine selector, screen area and FPS footer. CSS contain scaling preserves
the raster aspect ratio and the editor palette maps VIC indices to pixels.
Hardware has no VICE power, debug or input handlers. The Node backend uses
the route to the device to select an IPv4 receiver, binds both UDP sockets
before starting streams and accepts packets only from the resolved address.
One monitor can run per backend. A session token protects reads and stops.
Independent applications cannot detect each other's stream ownership.

The receiver serves packed frames and stereo samples over Theia's binary
RPC transport. It drops incomplete or superseded frames, retains up to
100 ms of PCM and inserts silence for missing audio packets. Web Audio
starts with a 45 ms scheduling margin. Video uses the audio clock and an
estimated raster midpoint. These are scheduling choices, not measurements
of physical A/V synchronization. The backend requests shutdown after about
three seconds without complete frames, audio or a reader. Normal application
shutdown also requests a stop. Check the device directly after a crash,
network loss or ambiguous start or stop response.

A ten-second muted Chromium test with live PAL input drew 500 frames,
received 2,502 stereo packets and reported no scheduling underruns. In a
separate six-second run through the built Electron app, the selector listed
the test device and the monitor reported 49–51 FPS with zero underruns.
The receiver counted four dropped frames by the first status update and
no further drops. Video starts before audio, so this includes startup.
The stop button returned to idle. Neither test evaluated audible quality.
