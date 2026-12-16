# LoRaWAN versus Wi-Fi for the sensor

Sample document.

## Summary

Chose LoRaWAN, decided 2026-09-22.

## Why

- Battery life: a LoRaWAN sensor sending every 30 minutes lasts about 18 months on two AA batteries. A Wi-Fi sensor lasted about 5 weeks in the prototype test.
- Range: LoRaWAN reaches the far end of a yard through walls. Garden Wi-Fi is often weak or missing.
- Cost: the radio adds $1.90 per sensor, but a gateway is needed ($24.80 landed).

## Trade-offs

- Needs the gateway, so the starter kit must include one.
- Data rate is low, fine for a reading every 30 minutes.
