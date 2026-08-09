# Fruit Gyro Ninja

A from-scratch desktop Fruit Ninja style prototype controlled by Android phone motion sensors over a USB cable.

## Part 1: Mobile App

The mobile app is `controller.html`. It runs in Chrome on Android and streams relative phone orientation.

## Part 2: PC App

The PC app is `index.html`. It runs the game on a canvas and can be tested with the mouse even before the phone is connected.

## Part 3: Connect Mobile and PC

1. Install Android Platform Tools so the `adb` command is available.
2. Enable Developer Options and USB Debugging on the Android phone.
3. Plug the phone into the computer with a USB cable.
4. Start the local server:

```powershell
python server.py
```

5. In a second terminal, forward the computer server to the phone:

```powershell
adb reverse tcp:8765 tcp:8765
```

6. Open the PC game:

```text
http://localhost:8765
```

7. On the Android phone, open Chrome and visit:

```text
http://localhost:8765/controller.html
```

8. Tap `Connect`, hold the phone upright, tap `Recenter`, then press `Start` on the PC game.

If `adb` is not recognized, install Android Studio or the standalone Android Platform Tools and add the platform-tools folder to your Windows `PATH`.
