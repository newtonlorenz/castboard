// GDEY042T81, 400 x 300 monochrome. No real network settings in this project.
#include <Arduino.h>
#include <WiFiClientSecure.h>
#include <HTTPClient.h>
#include <WiFi.h>
#include <GxEPD2_BW.h>
#include <SPI.h>
#if __has_include("secrets.h")
#include "secrets.h"
#else
// Compile-only profile. Supply an ignored secrets.h to enable the receiver.
constexpr char ssid[]="", password[]="", origin[]="", device[]="", key[]="", rootCA[]="";
#endif

using Panel = GxEPD2_420_GDEY042T81;
GxEPD2_BW<Panel, Panel::HEIGHT> screen(Panel(5,17,16,4)); // CS, DC, RST, BUSY
constexpr size_t bytes = Panel::WIDTH * Panel::HEIGHT / 8;
constexpr uint32_t pollMs = 300000;
constexpr unsigned fullEvery = 10;
static uint8_t pixels[bytes];
static String etag;
static unsigned changes;

static void updatePanel() {
  WiFiClientSecure tls;
  tls.setCACert(rootCA);
  HTTPClient http;
  const String base = String(origin)+"/api/devices/"+device;
  if (!http.begin(tls,base+"/frame")) return;
  http.setTimeout(15000);
  http.setFollowRedirects(HTTPC_DISABLE_FOLLOW_REDIRECTS);
  const char* headers[]={"ETag","X-Frame-Id","X-Frame-Format","X-Frame-Width","X-Frame-Height"};
  http.collectHeaders(headers,5);
  http.addHeader("Authorization",String("Bearer ")+key);
  if (etag.length()) http.addHeader("If-None-Match",etag);
  const int code=http.GET();
  if (code!=200 || http.getSize()!=int(bytes) || http.header("X-Frame-Format")!="mono1" ||
      http.header("X-Frame-Width")!="400" || http.header("X-Frame-Height")!="300") {
    http.end();
    return; // Includes 304. Preserve the old pixels.
  }
  const String next=http.header("ETag"), revision=http.header("X-Frame-Id");
  auto* stream=http.getStreamPtr();
  size_t received=0;
  const uint32_t start=millis();
  while (received<bytes && uint32_t(millis()-start)<20000) {
    const int count=stream->read(pixels+received,bytes-received);
    if (count>0) received+=count;
    else if (!stream->connected()) break;
    else delay(10);
  }
  http.end();
  if (received!=bytes || revision.length()!=32 || strspn(revision.c_str(),"0123456789abcdef")!=32) return;
  const bool full=changes++%fullEvery==0;
  if (full) screen.setFullWindow();
  else screen.setPartialWindow(0,0,Panel::WIDTH,Panel::HEIGHT);
  screen.firstPage();
  do {
    screen.fillScreen(GxEPD_WHITE);
    screen.drawBitmap(0,0,pixels,Panel::WIDTH,Panel::HEIGHT,GxEPD_WHITE,GxEPD_BLACK);
  } while (screen.nextPage());
  screen.powerOff();
  etag=next;
  HTTPClient ack;
  if (!ack.begin(tls,base+"/ack")) return;
  ack.addHeader("Authorization",String("Bearer ")+key);
  ack.addHeader("Content-Type","application/json");
  ack.POST(String("{\"revision\":\"")+revision+"\"}");
  ack.end();
}
void setup() {
  if (!strlen(ssid) || !strlen(key) || !strlen(rootCA) || !String(origin).startsWith("https://")) return;
  screen.init();
  WiFi.mode(WIFI_STA);
  WiFi.begin(ssid,password);
}
void loop() {
  if (WiFi.status()!=WL_CONNECTED) { delay(1000); return; }
  updatePanel();
  delay(pollMs);
}
