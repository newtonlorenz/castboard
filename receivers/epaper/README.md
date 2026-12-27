# Experimental 400 × 300 paper receiver

For the specific monochrome [GDEY042T81](https://github.com/ZinggJM/GxEPD2/blob/master/src/gdey/GxEPD2_420_GDEY042T81.h) using an ESP32 dev board and GxEPD2. This example has no physical test certification. Check the actual board, rated panel interface and vendor wiring documentation before use. The example uses default SPI and CS 5, DC 17, reset 16, busy 4. Adapt to the board as necessary.

1. Install the optional image renderer and the bundled monochrome example from Displays. Register a frame receiver using 400 × 300, mono1, touch off and the paper layout. Use a display-specific key and a trusted HTTPS endpoint.
2. Copy the following declarations into ignored src/secrets.h with local values. Use an origin without a trailing slash. Supply the actual server CA certificate as PEM.
3. Build with `pio run -d receivers/epaper`. The no-secrets build has no active connection. The demo never flashes hardware.

```cpp
constexpr char ssid[]="local-wifi", password[]="local-password";
constexpr char origin[]="https://display.example", device[]="paper", key[]="local-device-key";
constexpr char rootCA[]=R"(PEM certificate here)";
```

The example checks dimensions and exact byte length before drawing. One bit per pixel, MSB first, white is one. It polls every five minutes and uses the returned ETag. Unchanged frames and errors preserve the old image. A full refresh occurs at startup and every tenth changed update. The controller powers off between changes. The ESP32 remains awake, so this profile is intended for mains power. Tune refresh and sleep behavior only after testing the actual panel. A revision receipt follows the draw call.

Hardware acceptance still requires checking orientation, polarity, full and partial cycles, network loss and reconnection, memory headroom, power interruption and panel ghosting. Compare the output with paper-preview.png from the simulator.
