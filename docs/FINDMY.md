# Find my Bevel (design, for review)

Status: decided 16 Dec 2026 (the founder took the recommendations below), from the founder: a Bevel holds its owner's identity, money, health and passwords, so losing it matters. The owner must be able to find it, even when it's switched off, and a lost Bevel must be useless to whoever has it.

Two jobs, both needed: **finding it**, and **making sure a lost one gives nothing away**.

## 1. A lost Bevel gives nothing away

This matters more than finding it, because some lost Bevels won't be found.

- **Library protection on by default.** Today it's a choice in Settings (`SECURITY.md`). On a shipped Bevel it should be on from the first pairing: the library is encrypted with a key that only the owner's paired phones (and the recovery key) can unwrap. Someone holding the Bevel without the owner's phone reads nothing, and a restart locks it.
- **Full-disk encryption on the device,** with the key in the secure element (already planned in `SECURITY.md`), so nothing can be read off the storage chip.
- **Lost mode, from the app.** The owner marks it lost. The Bevel locks at once if it's reachable, or the next time it connects. It then refuses every phone, even paired ones, until the owner unlocks it with the recovery key. Pairing is closed.
- **Erase, from the app.** The owner can ask a lost Bevel to erase itself the next time it connects: it destroys its keys (instant, since everything is encrypted). The owner restores onto a new Bevel from the encrypted backup (already built: `POST /v1/vault/restore`).
- **Unpair it everywhere.** Removing a phone already revokes it; a lost Bevel's pairing on the owner's phones is kept, so it can be found and wiped.
- **Too many wrong recovery keys** erase it too (like a phone after ten wrong passcodes). Owner's setting.

Lost mode and erase reach the Bevel through Bevel Cloud when it's online somewhere else: the owner's phone signs the order, the Bevel checks the signature, and the cloud only passes it on.

## 2. Finding it, in four layers

| Layer | Finds it when | Needs | When |
|---|---|---|---|
| **Last seen** | It was last with one of the owner's devices | Software only | Now |
| **Nearby** | Within Bluetooth range of the owner's phone | Bluetooth (roadmap step 4), and a way to make a sound | With Bluetooth |
| **Anywhere** | Near any phone in the world, even switched off | Apple's Find My network or Google's Find Hub network, in the hardware | Device design (ODM) |
| **Online** | It's on someone's Wi-Fi | Bevel Cloud | With lost mode |

**Last seen (software, now).** Every time the app reaches the Bevel, the phone notes its own location and the time, on the phone only. The app shows "Last seen with you: about 2 hours ago" on a map. Nothing new leaves anyone's device: the location stays on the owner's phone, and the Bevel never learns it. It needs the phone's location permission, asked for with a plain reason.

**Nearby.** With Bluetooth, the app shows "Nearby" and a signal strength that grows as you walk towards it, and can make it **pulse its amber light**. A light doesn't help under a cushion, so the hardware should add a **small buzzer or speaker** to play a sound. That's a decision for the hardware design now.

**Anywhere, even when off.** This is how AirTags and phones are found: the device keeps sending a tiny Bluetooth signal with a changing, encrypted id; any nearby iPhone (or Android phone) passes its own location on, encrypted so that only the owner can read it. Apple and Google can't see where it is, and neither can Bevel.

- **Apple Find My network:** through Apple's MFi Find My accessory programme. Apple must approve the product; the Bevel then shows in the owner's Find My app (iPhone, Mac). Rules include anti-stalking alerts and a way to disable it.
- **Google Find Hub network:** through Google's Fast Pair and Find Hub specification, for Android owners.
- Some chips can do both. Which one, or both, is a decision with the manufacturer; the owners' phones decide which matters more.
- **Anti-stalking is required by both** (the DULT standard): a Bevel that travels with someone who isn't its owner alerts their phone. That's right for Bevel too: it must never be usable as a hidden tracker.

**"Even when it's off"** needs the hardware to be built for it:

- A **separate low-power Bluetooth chip** on its own always-on power, apart from the main computer, so the signal keeps going when Bevel Core is off.
- **A battery reserve:** the main system shuts down at a few percent and leaves the rest for the signal, which can then run for days to weeks.
- When the battery is completely flat, nothing can send; the last location reported stays.

**Online.** A lost Bevel that connects to a Wi-Fi network checks in with Bevel Cloud. In lost mode it reports the network's approximate position (from the Wi-Fi it can see), encrypted to the owner's phone, and takes the lock or erase order.

## The lock slider

The website promises that sliding the lock cuts Wi-Fi and Bluetooth in hardware, and that nothing leaves while it's locked. The find signal is Bluetooth. Two choices:

1. **The slider cuts the find signal too.** The promise stays absolute, but a Bevel lost while locked can only be found by its last-seen location.
2. **The find signal keeps going while locked,** on its own chip, sending only the changing encrypted id: no data, nothing received. The promise becomes "no data leaves while locked".

**Decided: 2**, explained plainly on the website and in the app, with a setting to turn finding off for owners who want the stricter promise.

## Build order

1. **Last seen** in the app (location on the phone, a map on the device screen). Small, and useful now.
2. **Library protection on by default** at first pairing, and **lost mode and erase** through Bevel Cloud, with signed orders.
3. **Hardware requirements to the manufacturer now:** a separate always-on Bluetooth chip, a battery reserve, a buzzer, and support for Find My and Find Hub. These are hard to add after the board is designed.
4. **Nearby** with Bluetooth (roadmap step 4).
5. **Find My and Find Hub** certification with Apple and Google.

## Decisions (16 Dec 2026)

1. **Both** Apple Find My and Google Find Hub, so every owner is covered whatever phone they use. Ask the manufacturer for a chip that supports both.
2. **A buzzer** in the hardware.
3. **The find signal keeps going while locked** (choice 2 above), with a setting to turn it off. The website's wording becomes "no data leaves while locked".
4. **Erase after too many wrong recovery keys is the owner's choice, off by default.** A 160-bit recovery key can't be guessed, so erasing by default would mostly risk the owner's own data.
