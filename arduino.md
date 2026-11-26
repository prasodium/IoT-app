#include <WiFi.h>
#include <HTTPClient.h>
#include <WiFiClientSecure.h>
#include <ArduinoJson.h>
#include <time.h>
#include <sys/time.h> 

// ======================== CONFIGURATION ========================
const char* ssid     = "vivo";
const char* pass     = "12345678";
const char* hexcode  = "A1A1A1";  
const char* api_host = "https://your-backend-url.example.com"; 

// Host without "https://" for DNS testing
const char* api_domain = "your-backend-url.example.com"; 

// PINS
#define GAS_PIN         35
#define RELAY_ON_PIN    26
#define RELAY_OFF_PIN   25
#define POWER_LED_PIN   2
#define WIFI_LED_PIN    15
#define MOTOR_ON_LED    18
#define MOTOR_OFF_LED   19

// SETTINGS
const int GAS_THRESHOLD    = 3600;
const int POLL_INTERVAL    = 5000; 
const char* ntpServer      = "time.google.com"; 

// STATE
bool localMotorState       = false;
unsigned long lastUpdate   = 0;
uint64_t motorTurnOffAtMillis = 0; 
bool timeIsSynced          = false; 

// ======================== HELPERS ========================

void pulseRelay(int pin) {
  Serial.printf(">>> RELAY PULSE: PIN %d\n", pin);
  digitalWrite(pin, HIGH);
  delay(1000);
  digitalWrite(pin, LOW);
}

void attemptNtpSync() {
  configTime(0, 0, ntpServer);
  Serial.print("Attempting NTP sync...");
  int timeout = 0;
  while (time(nullptr) < 100000 && timeout < 10) { 
    delay(500);
    Serial.print(".");
    timeout++;
  }
  if (time(nullptr) > 100000) {
    Serial.println("\n✅ NTP Synced!");
    timeIsSynced = true;
  } else {
    Serial.println("\n⚠️ NTP Failed. Will sync from API instead.");
  }
}

void syncClockFromBackend(uint64_t serverTimeMs) {
  if (serverTimeMs < 1000000000000ULL) return;
  time_t now = serverTimeMs / 1000;
  struct timeval tv = { .tv_sec = now, .tv_usec = 0 };
  settimeofday(&tv, NULL); 
  timeIsSynced = true;
  Serial.println("⏰ Clock synced from Backend.");
}

void sendStateToBackend(bool state) {
  if (WiFi.status() != WL_CONNECTED) return;
  WiFiClientSecure client;
  client.setInsecure(); 
  HTTPClient http;
  String url = String(api_host) + "/motors/" + hexcode + "/motor";
  if (http.begin(client, url)) {
    http.addHeader("Content-Type", "application/json");
    http.addHeader("User-Agent", "ESP32-IoT-app");
    String body = "{\"motor\":" + String(state ? "true" : "false") + "}";
    int code = http.PUT(body);
    if (code < 0) Serial.printf(">>> Error: %s\n", http.errorToString(code).c_str());
    else Serial.printf(">>> UPDATE STATE: %d\n", code);
    http.end();
  }
}

// ======================== CORE LOGIC ========================

void setup() {
  Serial.begin(115200);
  pinMode(GAS_PIN, INPUT);
  pinMode(RELAY_ON_PIN, OUTPUT);
  pinMode(RELAY_OFF_PIN, OUTPUT);
  pinMode(POWER_LED_PIN, OUTPUT);
  pinMode(WIFI_LED_PIN, OUTPUT);
  pinMode(MOTOR_ON_LED, OUTPUT);
  pinMode(MOTOR_OFF_LED, OUTPUT);
  digitalWrite(POWER_LED_PIN, HIGH);
  digitalWrite(MOTOR_OFF_LED, HIGH);

  WiFi.begin(ssid, pass);
  Serial.print("Connecting WiFi");
  int wifiTimeout = 0;
  while (WiFi.status() != WL_CONNECTED && wifiTimeout < 20) {
    delay(500);
    Serial.print(".");
    wifiTimeout++;
  }

  if (WiFi.status() == WL_CONNECTED) {
    Serial.println("\n✅ WiFi Connected!");
    Serial.print("IP: "); Serial.println(WiFi.localIP());
    
    // 🚩 DNS TEST: Can the ESP32 see your server?
    IPAddress resIP;
    if (WiFi.hostByName(api_domain, resIP)) {
        Serial.print("✅ DNS Success! Server IP: "); Serial.println(resIP);
    } else {
        Serial.println("❌ DNS FAILED! ESP32 cannot find your domain.");
    }

    attemptNtpSync();
  } else {
    Serial.println("\n❌ WiFi Failed. Retrying in loop...");
  }
}

void loop() {
  digitalWrite(WIFI_LED_PIN, (WiFi.status() == WL_CONNECTED) ? HIGH : LOW);
  int gasValue = analogRead(GAS_PIN);

  // Safety Switch
  if (gasValue > GAS_THRESHOLD && localMotorState == true) {
      pulseRelay(RELAY_OFF_PIN);
      localMotorState = false;
      digitalWrite(MOTOR_ON_LED, LOW);
      digitalWrite(MOTOR_OFF_LED, HIGH);
      sendStateToBackend(false);
      Serial.println("!!! SAFETY: GAS HIGH -> OFF");
  }

  // Timer Check
  if (timeIsSynced && localMotorState == true && motorTurnOffAtMillis > 0) {
    time_t now;
    time(&now);
    uint64_t nowMillis = (uint64_t)now * 1000;
    if (nowMillis >= motorTurnOffAtMillis) {
      pulseRelay(RELAY_OFF_PIN);
      localMotorState = false;
      digitalWrite(MOTOR_ON_LED, LOW);
      digitalWrite(MOTOR_OFF_LED, HIGH);
      sendStateToBackend(false);
      Serial.println("!!! TIMER EXPIRED -> OFF");
    }
  }

  // Polling Section
  if (millis() - lastUpdate > POLL_INTERVAL) {
    lastUpdate = millis();
    if (WiFi.status() == WL_CONNECTED) {
      WiFiClientSecure client;
      client.setInsecure();
      HTTPClient http;
      http.setTimeout(10000);

      // (1) Update Gas
      String gasUrl = String(api_host) + "/motors/" + hexcode + "/gas";
      if (http.begin(client, gasUrl)) {
        http.addHeader("Content-Type", "application/json");
        http.addHeader("User-Agent", "ESP32-IoT-app");
        String body = "{\"gas_level\":" + String(gasValue) + "}";
        int code = http.PUT(body);
        if (code < 0) Serial.printf(">>> GAS ERROR: %s\n", http.errorToString(code).c_str());
        else Serial.printf(">>> GAS: %d | HTTP: %d\n", gasValue, code);
        http.end();
      }

      // (2) Get Status
      String statusUrl = String(api_host) + "/motors/" + hexcode + "/device-status";
      if (http.begin(client, statusUrl)) {
        http.addHeader("User-Agent", "ESP32-IoT-app");
        int statusCode = http.GET();
        if (statusCode == 200) {
          String payload = http.getString();
          DynamicJsonDocument doc(512);
          deserializeJson(doc, payload);
          if (doc.containsKey("serverTime")) syncClockFromBackend(doc["serverTime"].as<uint64_t>());
          
          bool desiredOn = doc["current_on"];
          motorTurnOffAtMillis = doc["motorTurnOffTime"].as<uint64_t>();
          if (desiredOn != localMotorState) {
            localMotorState = desiredOn;
            if (localMotorState) {
              pulseRelay(RELAY_ON_PIN);
              digitalWrite(MOTOR_ON_LED, HIGH);
              digitalWrite(MOTOR_OFF_LED, LOW);
              Serial.println(">>> SYNC: ON");
            } else {
              pulseRelay(RELAY_OFF_PIN);
              digitalWrite(MOTOR_ON_LED, LOW);
              digitalWrite(MOTOR_OFF_LED, HIGH);
              Serial.println(">>> SYNC: OFF");
            }
          }
        } else if (statusCode < 0) {
          Serial.printf(">>> STATUS ERROR: %s\n", http.errorToString(statusCode).c_str());
        } else {
          Serial.printf("❌ Status API Http Code: %d\n", statusCode);
        }
        http.end();
      }
    } else {
      WiFi.begin(ssid, pass);
    }
  }
}