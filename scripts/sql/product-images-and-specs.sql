-- Product photos names and specs for the catalog.
-- Run this after a reseed so the shop keeps the right pictures and text.
-- Each row matches by product name prefix, so it works on rows created by any seed file.
-- Safe to run more than once.

BEGIN;

-- Alpine iLX-407
UPDATE products SET
  name = 'Alpine iLX-407 — 7-Inch Shallow-Chassis Digital Receiver',
  image_url = 'https://gentec-intl.com/cdn/shop/files/ILX-407_1_1024x.jpg?v=1719106312',
  description = $desc$Alpine iLX-407 7-inch shallow-chassis 2-DIN receiver with PowerStack. Wired CarPlay and Android Auto, HD Radio, HDMI and 2 camera inputs. Specs: 7 in anti-glare touchscreen, 800 x 480; 16W RMS x 4 built-in amp; 60 mm deep chassis; 3 x 4V pre-outs; 5-band EQ; 24-bit DAC; 6-channel time correction; 1.0 kg.$desc$
WHERE name LIKE 'Alpine iLX-407%';

-- Alpine iLX-507
UPDATE products SET
  name = 'Alpine iLX-507 — 7-Inch HD Digital Multimedia Receiver',
  image_url = 'https://cdn.shopify.com/s/files/1/0625/4677/2191/files/ILX-507_1.jpg?v=1719106854',
  description = $desc$Alpine iLX-507 7-inch HD double-DIN receiver with Hi-Res Audio. Wireless CarPlay and Android Auto, HD Radio, SiriusXM 360L ready, HDMI in and out. Specs: 7 in HD, 1280 x 720; 18W RMS x 4; Hi-Res 96 kHz/24-bit with LDAC; 2 camera inputs plus dash cam input; 3 x 4V pre-outs; 13-band parametric EQ; 1.4 kg.$desc$
WHERE name LIKE 'Alpine iLX-507%';

-- Alpine iLX-F509
UPDATE products SET
  name = 'Alpine iLX-F509 — Halo9 9-Inch Floating Touchscreen Receiver',
  image_url = 'https://cdn.shopify.com/s/files/1/0625/4677/2191/files/iLX-F509_1.jpg?v=1719107126',
  description = $desc$Alpine iLX-F509 Halo9 receiver with a 9-inch floating HD screen on a 1-DIN chassis. Wireless CarPlay and Android Auto, Hi-Res Audio, HDMI and 2 camera inputs. Specs: 9 in floating touchscreen, 1280 x 720; adjustable height, depth and angle; 18W RMS x 4; Hi-Res 96 kHz/24-bit with LDAC; HD Radio, SiriusXM 360L ready; 3 x 4V pre-outs; 13-band EQ; 2.3 kg.$desc$
WHERE name LIKE 'Alpine iLX-F509%';

-- Alpine iLX-F511
UPDATE products SET
  name = 'Alpine iLX-F511 — Halo11 11-Inch Floating Touchscreen Receiver',
  image_url = 'https://cdn.shopify.com/s/files/1/0625/4677/2191/files/iLX-F511_1.jpg?v=1719107397',
  description = $desc$Alpine iLX-F511 Halo11 receiver with an 11-inch floating HD screen on a 1-DIN chassis. Wireless CarPlay and Android Auto, Hi-Res Audio, HDMI and 2 camera inputs. Specs: 11 in floating touchscreen, 1280 x 720; adjustable height, depth and angle; 18W RMS x 4; Hi-Res 96 kHz/24-bit with LDAC; HD Radio, SiriusXM 360L ready; 3 x 4V pre-outs; 13-band EQ; 2.6 kg.$desc$
WHERE name LIKE 'Alpine iLX-F511%';

-- Alpine iLX-W650
UPDATE products SET
  name = 'Alpine iLX-W650 — 7-Inch Ultra-Shallow Digital Receiver',
  image_url = 'https://pacificstereo.com/media/catalog/product/cache/74c1057f7991b4edb2bc7bdaa94de933/a/l/alpine-ilx-w650-01_1.jpg',
  description = $desc$Alpine iLX-W650 7-inch ultra-shallow receiver with PowerStack. Wired CarPlay and Android Auto in a 50 mm deep chassis. Specs: 7 in touchscreen, 800 x 480; 16W RMS / 50W peak x 4; 50 mm chassis; 3 x 4V pre-outs; 9-band parametric EQ; time correction; 2 camera inputs; SiriusXM ready.$desc$
WHERE name LIKE 'Alpine iLX-W650%';

-- Alpine iLX-W670
UPDATE products SET
  name = 'Alpine iLX-W670 — 7-Inch Shallow-Chassis Digital Receiver with PowerStack',
  image_url = 'https://thepowercentre.ca/files/image/attachment/58355/ILX-W670.jpg',
  description = $desc$Alpine iLX-W670 7-inch shallow-chassis receiver with PowerStack and Sound Boost. Wired CarPlay and Android Auto, 13-band EQ, Lighting Link control. Specs: 6.75 in capacitive touchscreen, 800 x 480; 16W RMS / 50W peak x 4; 3 x 4V pre-outs (front, rear, sub); 6-channel time correction; front, rear and sub crossovers; 1 USB, 1 AUX, 1 camera input.$desc$
WHERE name LIKE 'Alpine iLX-W670%';

-- Alpine R-A60F
UPDATE products SET
  name = 'Alpine R-A60F — R-Series High-Resolution Amplifier',
  image_url = 'https://www.performancecaraudio.com.au/wp-content/uploads/2019/05/alpine-ra60f-melbourne-1024x768.jpg',
  description = $desc$Alpine R-A60F R-Series Class D 4-channel amplifier, Hi-Res Audio certified. Specs: 4/3/2-channel; 100W RMS x 4 at 4 ohm; 150W RMS x 4 at 2 ohm; 300W RMS x 2 bridged; 1200W max; 10Hz-45kHz; THD+N under 0.03%; damping factor over 500; variable high-pass, low-pass and band-pass; 273 x 50.8 x 200 mm; 3.2 kg.$desc$
WHERE name LIKE 'Alpine R-A60F%';

-- Alpine R-A75M
UPDATE products SET
  name = 'Alpine R-A75M — R-Series High-Resolution Amplifier',
  image_url = 'https://www.alpine-europe.com/fileadmin/_productdb/imagecache/480x360_R-A75M.jpg',
  description = $desc$Alpine R-A75M R-Series Class D mono subwoofer amplifier. Specs: 500W RMS x 1 at 4 ohm; 750W RMS x 1 at 2 ohm; 1500W max; 10Hz-400Hz; low-pass 50-400Hz and subsonic 8-40Hz; bass EQ 0 to +12dB at 50Hz; damping factor over 1500; buffered pre-out; 273 x 50.8 x 200 mm; 3.2 kg.$desc$
WHERE name LIKE 'Alpine R-A75M%';

-- Alpine R-A90S
UPDATE products SET
  name = 'Alpine R-A90S — R-Series High-Resolution Amplifier',
  image_url = 'https://www.alpine-europe.com/fileadmin/_productdb/imagecache/480x360_R-A90S.jpg',
  description = $desc$Alpine R-A90S R-Series Class D 6-channel amplifier with staggered power, Hi-Res Audio certified. Specs: 75W RMS x 4 at 4 ohm plus 150W RMS x 2; 100W RMS x 4 at 2 ohm plus 250W x 2; bridged 200W x 2 plus 500W x 1; 10Hz-45kHz; S/N over 85dB; speaker-level inputs; 273 x 51 x 324 mm; 4.52 kg.$desc$
WHERE name LIKE 'Alpine R-A90S%';

-- Alpine R2-A150M
UPDATE products SET
  name = 'Alpine R2-A150M — Next-Gen R-Series Hi-Res Amplifier',
  image_url = 'https://www.alpine.co.uk/fileadmin/products/R2-A150M/product-pic/R2-A150M_R-Series-Mono-Power-Amplifier.jpg',
  description = $desc$Alpine R2-A150M next-gen R-Series Class D mono amplifier. Specs: 700W RMS x 1 at 4 ohm; 1200W RMS x 1 at 2 ohm; 1500W RMS x 1 at 1 ohm; 2300W max; 10Hz-400Hz; low-pass 50-400Hz and subsonic 8-40Hz; bass EQ 0 to +12dB at 50Hz; damping factor over 250; one-side terminals; RUX-KNOB2 ready; 341 x 65 x 185 mm; 5.0 kg.$desc$
WHERE name LIKE 'Alpine R2-A150M%';

-- JVC KW-M150BT
UPDATE products SET
  name = 'JVC KW-M150BT — 6.8-Inch Digital Media Receiver',
  image_url = 'https://mickeyshorr.com/images/thumbs/000/0009681_jvc-kw-m150bt.jpeg',
  description = $desc$JVC KW-M150BT 6.8-inch digital media receiver without a disc drive. Capacitive screen, Bluetooth, USB mirroring for Android and rear camera input. Specs: 6.8 in 800x480; no CarPlay or Android Auto; 16W RMS x 4 (45W peak); 3 pre-out pairs front rear sub; rear USB 1.5A; 75 mm short chassis; 1.2 kg.$desc$
WHERE name LIKE 'JVC KW-M150BT%';

-- JVC KW-M560BT
UPDATE products SET
  name = 'JVC KW-M560BT — 6.8-Inch Digital Media Receiver with CarPlay',
  image_url = 'https://www.theaccessoryshop.co.za/wp-content/uploads/2022/03/JVC-Kw-M560bt-2din1.jpg',
  description = $desc$JVC KW-M560BT 6.8-inch digital media receiver with wired CarPlay and Android Auto. Bluetooth, USB mirroring and rear camera input. Specs: 6.8 in WVGA 800x480; 22W RMS x 4 (50W peak); 2 pre-outs plus sub (2.0V); 13-band EQ; time alignment; 75 mm short chassis; 1.3 kg.$desc$
WHERE name LIKE 'JVC KW-M560BT%';

-- JVC KW-M590BT
UPDATE products SET
  name = 'JVC KW-M590BT — 6.8-Inch WSVGA Digital Media Receiver',
  image_url = 'https://drivingsound.co.nz/wp-content/uploads/2024/09/KWM590BT.jpg',
  description = $desc$JVC KW-M590BT 6.8-inch WSVGA digital media receiver with wired CarPlay and Android Auto. Specs: 6.8 in 1024x600 capacitive; 22W RMS x 4 (50W peak); 2 pre-outs plus sub (2.5V); rear camera input; USB 2.1A; 13-band EQ; time alignment; short chassis; 1.07 kg.$desc$
WHERE name LIKE 'JVC KW-M590BT%';

-- JVC KW-M785BW
UPDATE products SET
  name = 'JVC KW-M785BW — 6.8-Inch Wireless CarPlay Receiver',
  image_url = 'https://cdn11.bigcommerce.com/s-6nj5m0sg5f/images/stencil/1280x1280/products/9223/213633/%24_57__89102.1785569059.jpg?c=2',
  description = $desc$JVC KW-M785BW 6.8-inch digital media receiver with wireless CarPlay and Android Auto. HDMI input and 3 camera inputs. Specs: 6.8 in WVGA 800x480; 22W RMS x 4 (50W peak); 3 pre-out pairs (2.5V); 13-band EQ; 75 mm short chassis; 1.0 kg.$desc$
WHERE name LIKE 'JVC KW-M785BW%';

-- JVC KW-M795BW
UPDATE products SET
  name = 'JVC KW-M795BW — 6.9-Inch HD Wireless CarPlay Receiver',
  image_url = 'https://cdn11.bigcommerce.com/s-oqfwjl/images/stencil/1280x1280/products/74373/504177/kw-m795bw-01__1__50699.1762792155.jpg?c=2',
  description = $desc$JVC KW-M795BW 6.92-inch HD digital media receiver with wireless CarPlay and Android Auto. HDMI, HD rear camera and wireless mirroring. Specs: 6.92 in 1280x720 capacitive; 22W RMS x 4 (50W peak); 3 pre-out pairs 3.0V; 2 camera inputs; USB 2.1A; 13-band EQ; 1.14 kg.$desc$
WHERE name LIKE 'JVC KW-M795BW%';

-- JVC KW-M875BW
UPDATE products SET
  name = 'JVC KW-M875BW — 6.8-Inch Wireless CarPlay Receiver with HDMI',
  image_url = 'https://cdn11.bigcommerce.com/s-6nj5m0sg5f/images/stencil/1280x1280/products/13174/249177/01__28531.1785568762.jpg?c=2',
  description = $desc$JVC KW-M875BW 6.8-inch digital media receiver with wireless CarPlay and Android Auto. Micro HDMI input and up to 4 camera inputs. Specs: 6.75 in 800x480 resistive; 22W RMS x 4 (50W peak); 3 pre-out pairs 5.0V; USB-C 3A; iDatalink Maestro ready; 1.3 kg.$desc$
WHERE name LIKE 'JVC KW-M875BW%';

-- JVC KW-V660BT
UPDATE products SET
  name = 'JVC KW-V660BT — 6.8-Inch DVD Receiver with CarPlay',
  image_url = 'https://breakersstereoandperformance.com/wp-content/uploads/2024/05/JVC-Kenwood-KW-V660BT.jpg',
  description = $desc$JVC KW-V660BT 6.8-inch DVD receiver with wired CarPlay and Android Auto. Single disc player, Bluetooth and rear camera input. Specs: 6.8 in 800x480; 22W RMS x 4 (50W peak); 2 pre-outs plus sub (2.0V); 13-band EQ; time alignment; 2.0 kg.$desc$
WHERE name LIKE 'JVC KW-V660BT%';

-- JVC KW-V850BT
UPDATE products SET
  name = 'JVC KW-V850BT — 6.8-Inch DVD Receiver with CarPlay',
  image_url = 'https://freemanscarstereo.com/cdn/shop/files/fcs-040-kw-v850bt-front-2000_1024x.jpg?v=1795030459',
  description = $desc$JVC KW-V850BT 6.8-inch DVD receiver with wired CarPlay and Android Auto. Dual USB and 2 camera inputs. Specs: 6.8 in 800x480 resistive; 22W RMS x 4 (50W peak); 3 pre-out pairs 4.0V; dual USB 1.5A; 13-band EQ; time alignment; 2.0 kg.$desc$
WHERE name LIKE 'JVC KW-V850BT%';

-- JVC KW-Z1000W
UPDATE products SET
  name = 'JVC KW-Z1000W — 10.1-Inch HD Floating Receiver',
  image_url = 'https://showtimeelectronics.com/cdn/shop/products/jvc-kw-z1000w-10-1-digital-multimedia-receiver-apple-carplayandroid-auto-showtime-electronics-3_934x494.png?v=1668807763',
  description = $desc$JVC KW-Z1000W 10.1-inch HD floating receiver with wireless CarPlay and Android Auto. HDMI input and 4 camera inputs. Specs: 10.1 in 1280x720; adjustable height angle and depth; 22W RMS x 4 (50W peak); 3 pre-out pairs 5.0V; iDatalink Maestro ready; 3.25 kg.$desc$
WHERE name LIKE 'JVC KW-Z1000W%';

-- Kenwood DDX376BT
UPDATE products SET
  name = 'Kenwood DDX376BT — 6.2-Inch DVD Receiver with Bluetooth',
  image_url = 'https://origin.kenwood.com/usa/car/caraudio/navigation_multimedia/ddx376bt/images/image_productKV.png',
  description = $desc$Kenwood DDX376BT 6.2-inch DVD receiver with Bluetooth. It plays CDs and DVDs and has no CarPlay or Android Auto. Specs: 6.2 in WVGA 800x480 resistive touchscreen; 22W RMS x 4, 50W max; 3 pre-outs at 4V; 13-band EQ; rear USB and camera input; 1.7 kg.$desc$
WHERE name LIKE 'Kenwood DDX376BT%';

-- Kenwood DDX5707S
UPDATE products SET
  name = 'Kenwood DDX5707S — 6.75-Inch DVD Receiver with CarPlay',
  image_url = 'https://origin.kenwood.com/usa/car/caraudio/navigation_multimedia/ddx5707s/images/image_productKV.png',
  description = $desc$Kenwood DDX5707S 6.75-inch DVD receiver with wired CarPlay and Android Auto. High-res FLAC and WAV playback from USB. Specs: 6.75 in WVGA 800x480 capacitive; 21W RMS x 4, 45W max; 5-channel 2V pre-outs plus sub; 13-band EQ with time alignment; rear USB, camera and A/V inputs.$desc$
WHERE name LIKE 'Kenwood DDX5707S%';

-- Kenwood DDX6706S
UPDATE products SET
  name = 'Kenwood DDX6706S — 6.8-Inch DVD Receiver with CarPlay',
  image_url = 'https://origin.kenwood.com/usa/car/caraudio/navigation_multimedia/ddx6706s/images/image_productKV.png',
  description = $desc$Kenwood DDX6706S 6.8-inch DVD receiver with wired CarPlay, Android Auto and dual camera inputs. Hi-Res Audio ready. Specs: 6.8 in WVGA 800x480 resistive; 22W RMS x 4, 50W max; 6-channel pre-outs at 4V; 13-band EQ; front and rear camera inputs; iDatalink Maestro ready.$desc$
WHERE name LIKE 'Kenwood DDX6706S%';

-- Kenwood DDX8706S
UPDATE products SET
  name = 'Kenwood DDX8706S — 6.95-Inch DVD Receiver with Wireless CarPlay',
  image_url = 'https://origin.kenwood.com/usa/car/caraudio/navigation_multimedia/ddx8706s/images/image_productKV.png',
  description = $desc$Kenwood DDX8706S 6.95-inch DVD receiver with wireless and wired CarPlay and Android Auto. Built-in Wi-Fi and Hi-Res Audio. Specs: 6.95 in WVGA 800x480 resistive; 22W RMS x 4; 6-channel pre-outs at 4V; dual USB; front and rear camera inputs; FLAC and WAV up to 24-bit/192 kHz.$desc$
WHERE name LIKE 'Kenwood DDX8706S%';

-- Kenwood DDX9707S
UPDATE products SET
  name = 'Kenwood DDX9707S — 6.95-Inch DVD Receiver with Wireless CarPlay',
  image_url = 'https://origin.kenwood.com/usa/car/caraudio/navigation_multimedia/ddx9707s/images/image_productKV.png',
  description = $desc$Kenwood DDX9707S 6.95-inch DVD receiver with wireless CarPlay and Android Auto, Hi-Res Audio and dash camera link. Specs: 6.95 in WVGA 800x480 resistive; 22W RMS x 4, 50W max; 3 pre-outs at 4V; 4 camera inputs; 13-band EQ with time alignment; Wi-Fi certified.$desc$
WHERE name LIKE 'Kenwood DDX9707S%';

-- Kenwood DMX1057XR
UPDATE products SET
  name = 'Kenwood DMX1057XR — 10.1-Inch HD Floating Receiver',
  image_url = 'https://cdn11.bigcommerce.com/s-ei4vkw/images/stencil/1280x1280/products/3327/10688/Kenwood-Excelon-DMX1057XR-DMX1057XR_9194__30958.1741975853.jpg?c=2',
  description = $desc$Kenwood Excelon Reference DMX1057XR 10.1-inch HD floating receiver. Wireless CarPlay and Android Auto, built-in HD Radio and Wi-Fi. Specs: 10.1 in 1280x720 capacitive; floating 2-DIN chassis; mechless; 22W RMS x 4; 3 pre-outs at 5V; 4 camera inputs; FLAC, WAV and DSD playback; 7.28 lb.$desc$
WHERE name LIKE 'Kenwood DMX1057XR%';

-- Kenwood DMX1058XR
UPDATE products SET
  name = 'Kenwood DMX1058XR — 10.1-Inch HD Excelon Floating Receiver',
  image_url = 'https://gibbyselectronicsupermarket.ca/cdn/shop/files/Kenwood_eXcelon_DMX1058XR_Receiver_0006_Layer3.jpg?v=1749739163&width=1214',
  description = $desc$Kenwood Excelon Reference DMX1058XR 10.1-inch HD floating receiver. Wireless CarPlay and Android Auto, HD Radio, microHDMI input and 4 camera inputs. Specs: 10.1 in 1280x720 capacitive; 1-DIN floating chassis; mechless; 22W RMS x 4; 6-channel pre-outs at 5V; USB-C; 13-band parametric EQ.$desc$
WHERE name LIKE 'Kenwood DMX1058XR%';

-- Kenwood DMX4707S
UPDATE products SET
  name = 'Kenwood DMX4707S — 6.75-Inch Digital Media Receiver with CarPlay',
  image_url = 'https://origin.kenwood.com/usa/car/caraudio/navigation_multimedia/dmx4707s/images/image_productKV.png',
  description = $desc$Kenwood DMX4707S 6.75-inch digital media receiver with wired CarPlay and Android Auto in a short chassis. Specs: 6.75 in WVGA 800x480 capacitive; mechless; 21W RMS x 4, 45W max; 3 pairs of 2V pre-outs plus sub; 13-band EQ; rear USB and camera input.$desc$
WHERE name LIKE 'Kenwood DMX4707S%';

-- Kenwood DMX4710S
UPDATE products SET
  name = 'Kenwood DMX4710S — 6.8-Inch Digital Multimedia Receiver',
  image_url = 'https://origin.kenwood.com/usa/car/caraudio/navigation_multimedia/dmx4710s/images/image_productKV.png',
  description = $desc$Kenwood DMX4710S 6.8-inch digital media receiver with wired CarPlay and Android Auto and a short chassis. Specs: 6.8 in WSVGA 1024x600 capacitive; mechless; 22W RMS x 4, 50W max; 3 pairs of 2.5V pre-outs plus sub; 13-band EQ with time alignment; iDatalink Maestro ready; 1.05 kg.$desc$
WHERE name LIKE 'Kenwood DMX4710S%';

-- Kenwood DMX5020S
UPDATE products SET
  name = 'Kenwood DMX5020S — 6.8-Inch Digital Multimedia Receiver',
  image_url = 'https://origin.kenwood.com/asia/car/visual_navigation/dmx5020s/images/image_productKV.png',
  description = $desc$Kenwood DMX5020S 6.8-inch digital multimedia receiver with a short chassis. Wired Apple CarPlay and Android Auto, USB mirroring for Android and built-in Bluetooth. Specs: 6.8 in WVGA 800 x 480 capacitive screen; 22W RMS x 4; 13-band EQ with digital time alignment; 2V 2 pre-outs plus subwoofer out; rear camera input.$desc$
WHERE name LIKE 'Kenwood DMX5020S%';

-- Kenwood DMX5023S
UPDATE products SET
  name = 'Kenwood DMX5023S — 6.8-Inch Digital Multimedia Receiver',
  image_url = 'https://origin.kenwood.com/asia/car/visual_navigation/dmx5023s/images/image_productKV.png',
  description = $desc$Kenwood DMX5023S 6.8-inch digital multimedia receiver with a short chassis. Wired Apple CarPlay and Android Auto, USB mirroring for iPhone and Android. Specs: 6.8 in WSVGA 1024 x 600 capacitive screen; 22W RMS x 4; 13-band EQ with digital time alignment; 2.5V 2 pre-outs plus mono sub out; rear camera input with parking guidelines.$desc$
WHERE name LIKE 'Kenwood DMX5023S%';

-- Kenwood DMX709S
UPDATE products SET
  name = 'Kenwood DMX709S — eXcelon 6.8-Inch Multimedia Receiver',
  image_url = 'https://origin.kenwood.com/ca/car/caraudio/excelon/dmx709s/images/image_productKV.png',
  description = $desc$Kenwood eXcelon DMX709S 6.8-inch digital multimedia receiver. Wired Apple CarPlay and Android Auto, built-in HD Radio, USB mirroring for Android. Specs: 6.8 in WVGA 800 x 480 capacitive screen; 22W RMS x 4; 13-band EQ with digital time alignment; 3 camera inputs; 3 pre-outs 5V; short chassis.$desc$
WHERE name LIKE 'Kenwood DMX709S%';

-- Kenwood DMX7709S
UPDATE products SET
  name = 'Kenwood DMX7709S — 6.8-Inch Digital Multimedia Receiver',
  image_url = 'https://origin.kenwood.com/usa/car/caraudio/navigation_multimedia/dmx7709s/images/image_productKV.png',
  description = $desc$Kenwood DMX7709S 6.8-inch digital multimedia receiver. Wired Apple CarPlay and Android Auto, USB mirroring for Android, built-in Bluetooth. Specs: 6.8 in WVGA 800 x 480 capacitive screen; 22W RMS x 4; 13-band EQ with digital time alignment; 3 camera inputs; 3 pre-outs 4V; short chassis.$desc$
WHERE name LIKE 'Kenwood DMX7709S%';

-- Kenwood DMX809S
UPDATE products SET
  name = 'Kenwood DMX809S — eXcelon 6.8-Inch Multimedia Receiver',
  image_url = 'https://gibbyselectronicsupermarket.ca/cdn/shop/files/Kenwood_eXcelon_DMX809S_1.jpg?v=1697654567&width=1000',
  description = $desc$Kenwood eXcelon DMX809S 6.8-inch digital multimedia receiver. Wired and wireless Apple CarPlay and Android Auto, built-in HD Radio. Specs: 6.8 in WVGA 800 x 480 capacitive screen; 22W RMS x 4; 13-band EQ with digital time alignment; 3 camera inputs; 3 pre-outs 5V; SiriusXM ready.$desc$
WHERE name LIKE 'Kenwood DMX809S%';

-- Kenwood DMX8709S
UPDATE products SET
  name = 'Kenwood DMX8709S — 6.8-Inch Digital Multimedia Receiver',
  image_url = 'https://www.cartoys.com/cdn/shop/files/kenwood-dmx8709s-68-media-receiver-3647806_1024x.png?v=1779934991',
  description = $desc$Kenwood DMX8709S 6.8-inch digital multimedia receiver. Wired and wireless Apple CarPlay, wireless Android Auto, USB mirroring for Android. Specs: 6.8 in WVGA 800 x 480 capacitive screen; 22W RMS x 4; 13-band EQ with digital time alignment; 3 camera inputs; 3 pre-outs 4V; 75 mm short chassis.$desc$
WHERE name LIKE 'Kenwood DMX8709S%';

-- Kenwood DMX958XR
UPDATE products SET
  name = 'Kenwood DMX958XR — eXcelon Reference 6.8-Inch Receiver',
  image_url = 'https://origin.kenwood.com/usa/car/excelon_reference/dmx958xr/images/image_productKV.png',
  description = $desc$Kenwood eXcelon Reference DMX958XR 6.8-inch HD digital multimedia receiver. Wireless Apple CarPlay and Android Auto, Hi-Res Audio wireless, USB-C. Specs: 6.8 in HD 1280 x 720 capacitive screen; 22W RMS x 4; 13-band EQ with digital time alignment; 4 camera inputs; 3 pre-outs 5V.$desc$
WHERE name LIKE 'Kenwood DMX958XR%';

-- Kenwood DNX577S
UPDATE products SET
  name = 'Kenwood DNX577S — 6.8-Inch Navigation Multimedia Receiver',
  image_url = 'https://origin.kenwood.com/ca/car/caraudio/navigation_multimedia/dnx577s/images/image_productKV.png',
  description = $desc$Kenwood DNX577S 6.8-inch navigation multimedia receiver with Garmin navigation. Wired Apple CarPlay and Android Auto, Hi-Res Audio, 4 camera inputs. Specs: 6.8 in WVGA 800 x 480 screen; 22W RMS x 4; 3 pre-outs 4V; built-in Bluetooth; dash camera link; DVD playback.$desc$
WHERE name LIKE 'Kenwood DNX577S%';

-- Kenwood DNX697S
UPDATE products SET
  name = 'Kenwood DNX697S — eXcelon 6.8-Inch Navigation Receiver',
  image_url = 'https://origin.kenwood.com/ca/car/caraudio/excelon/dnx697s/images/image_productKV.png',
  description = $desc$Kenwood eXcelon DNX697S 6.8-inch navigation receiver with Garmin navigation. Wired Apple CarPlay and Android Auto, built-in HD Radio, 3 camera inputs. Specs: 6.8 in WVGA 800 x 480 screen; 22W RMS x 4; 3 pre-outs 5V; Hi-Res Audio; built-in Bluetooth; DVD playback.$desc$
WHERE name LIKE 'Kenwood DNX697S%';

-- Kenwood DNX997XR
UPDATE products SET
  name = 'Kenwood DNX997XR — eXcelon Reference Navigation Receiver',
  image_url = 'https://origin.kenwood.com/ca/car/caraudio/excelon_reference/dnx997xr/images/image_productKV.png',
  description = $desc$Kenwood eXcelon Reference DNX997XR 6.8-inch HD navigation receiver with Garmin 3D navigation. Wireless Apple CarPlay and Android Auto, Hi-Res Audio wireless, HD Radio and WiFi. Specs: 6.8 in HD 1280 x 720 capacitive screen; 22W RMS x 4; 4 camera inputs; 3 pre-outs 5V; 2 USB and SD.$desc$
WHERE name LIKE 'Kenwood DNX997XR%';

-- Pioneer DMH-1770NEX
UPDATE products SET
  name = 'Pioneer DMH-1770NEX — 6.8-Inch Wired CarPlay Receiver',
  image_url = 'https://usa.pioneer/cdn/shop/files/7ef2bb61a477e35326d77ae2fda2c8c2fed262df_0cb3335e-c85a-46ee-adde-1dfa5610c0ce.jpg?v=1778109742&width=1200',
  description = $desc$Pioneer DMH-1770NEX 6.8-inch 2-DIN digital media receiver with wired CarPlay and Android Auto, Bluetooth and SiriusXM-ready. Specs: 6.8 in WVGA 800 x 480 capacitive; 14W RMS x 4 (CTA-2006); 6-channel 2V pre-outs; 13-band EQ; backup camera input.$desc$
WHERE name LIKE 'Pioneer DMH-1770NEX%';

-- Pioneer DMH-2660NEX
UPDATE products SET
  name = 'Pioneer DMH-2660NEX — 6.8-Inch HD Radio Receiver',
  image_url = 'https://usa.pioneer/cdn/shop/files/e2e180163e30f2271a5774165c9a17e98f0aa862.jpg?v=1778110288&width=1200',
  description = $desc$Pioneer DMH-2660NEX 6.8-inch 2-DIN receiver with wired CarPlay and Android Auto, built-in HD Radio and SiriusXM-ready. Specs: 6.8 in WVGA 800 x 480 capacitive; 14W RMS x 4 (CTA-2006); 6-channel 4V pre-outs; two camera inputs; Maestro compatible.$desc$
WHERE name LIKE 'Pioneer DMH-2660NEX%';

-- Pioneer DMH-W2770NEX
UPDATE products SET
  name = 'Pioneer DMH-W2770NEX — 6.8-Inch Wireless CarPlay Receiver',
  image_url = 'https://usa.pioneer/cdn/shop/files/c258c1c3c88147c2076ee416dc4852e2d542d3c3_1cda1984-0a7b-41d8-b860-e515f40633d2.jpg?v=1778110353&width=1200',
  description = $desc$Pioneer DMH-W2770NEX 6.8-inch 2-DIN receiver with wired and wireless CarPlay and Android Auto plus built-in WiFi. Specs: 6.8 in WVGA 800 x 480 capacitive; 14W RMS x 4 (CTA-2006); 6-channel 2V pre-outs; 13-band EQ; Bluetooth.$desc$
WHERE name LIKE 'Pioneer DMH-W2770NEX%';

-- Pioneer DMH-W3000NEX
UPDATE products SET
  name = 'Pioneer DMH-W3000NEX — 6.8-Inch L-Chassis Wireless Receiver',
  image_url = 'https://usa.pioneer/cdn/shop/files/7a42765462ddccdd8bd12f65e281ceb62346dc82.jpg?v=1753826777&width=1200',
  description = $desc$Pioneer DMH-W3000NEX 6.8-inch receiver on an L-shape 1-DIN chassis only 125 mm deep, with wired and wireless CarPlay and Android Auto. Specs: 6.8 in WVGA capacitive; 14W RMS x 4; 6-channel 4V pre-outs; built-in WiFi; SiriusXM-ready.$desc$
WHERE name LIKE 'Pioneer DMH-W3000NEX%';

-- Pioneer DMH-W3050NEX
UPDATE products SET
  name = 'Pioneer DMH-W3050NEX — 6.8-Inch L-Chassis Receiver with HD Radio',
  image_url = 'https://usa.pioneer/cdn/shop/files/3d39fe4097c7c6bc651f9ca48e057c0566441ecc.jpg?v=1778089862&width=1200',
  description = $desc$Pioneer DMH-W3050NEX 6.8-inch L-shape chassis receiver with wired and wireless CarPlay and Android Auto, HD Radio and Maestro support. Specs: 6.8 in WVGA capacitive; 14W RMS x 4; 6-channel 4V pre-outs; built-in WiFi; SiriusXM-ready.$desc$
WHERE name LIKE 'Pioneer DMH-W3050NEX%';

-- Pioneer DMH-W4660NEX
UPDATE products SET
  name = 'Pioneer DMH-W4660NEX — 6.8-Inch Short-Chassis Wireless Receiver',
  image_url = 'https://usa.pioneer/cdn/shop/files/f0fcae34f88577f23726db5981e3c3f207321784_64839796-8ac2-49fa-9649-f0bd7ab1a0ff.jpg?v=1778109541&width=1200',
  description = $desc$Pioneer DMH-W4660NEX 6.8-inch short-chassis receiver with wired and wireless CarPlay and Android Auto and Alexa built in. Specs: 6.8 in WVGA capacitive; 14W RMS x 4; 3 pairs of 4V pre-outs; HD Radio; SiriusXM-ready; Maestro compatible.$desc$
WHERE name LIKE 'Pioneer DMH-W4660NEX%';

-- Pioneer DMH-WC5700NEX
UPDATE products SET
  name = 'Pioneer DMH-WC5700NEX — 6.8-Inch Modular Hideaway Receiver',
  image_url = 'https://usa.pioneer/cdn/shop/files/58ce72bdcd2489e98d68756fc279c1c5bd1af21a.jpg?v=1750728226&width=1200',
  description = $desc$Pioneer DMH-WC5700NEX modular receiver: 6.8-inch screen with a separate hideaway chassis, Hi-Res certified, wired and wireless CarPlay and Android Auto. Specs: 6.8 in capacitive; 14W RMS x 4; 3 pairs of 4V pre-outs; HD Radio; SiriusXM-ready.$desc$
WHERE name LIKE 'Pioneer DMH-WC5700NEX%';

-- Pioneer DMH-WC6600NEX
UPDATE products SET
  name = 'Pioneer DMH-WC6600NEX — 9-Inch Modular Hideaway Receiver',
  image_url = 'https://usa.pioneer/cdn/shop/files/5f0c59f0644071339745f04590289de8684e37e7.jpg?v=1778109727&width=1200',
  description = $desc$Pioneer DMH-WC6600NEX modular receiver with a 9-inch HD-720 screen on a hideaway chassis and wired or wireless CarPlay and Android Auto. Specs: 9 in 1280 x 720 capacitive; 14W RMS x 4; 6-channel 4V pre-outs; HD Radio; Hi-Res certified.$desc$
WHERE name LIKE 'Pioneer DMH-WC6600NEX%';

-- Pioneer DMH-WT3800NEX
UPDATE products SET
  name = 'Pioneer DMH-WT3800NEX — 9-Inch Floating Wireless Receiver',
  image_url = 'https://pacificstereo.com/media/catalog/product/cache/74c1057f7991b4edb2bc7bdaa94de933/p/i/pioneer-dmh-wt3800nex-01.jpg',
  description = $desc$Pioneer DMH-WT3800NEX 9-inch floating screen on a 1-DIN chassis with wired and wireless CarPlay and Android Auto. Specs: 9 in capacitive HD; 14W RMS x 4; 13-band EQ; built-in WiFi; SiriusXM-ready; Maestro and Axxess compatible.$desc$
WHERE name LIKE 'Pioneer DMH-WT3800NEX%';

-- Pioneer DMH-WT5000NEX
UPDATE products SET
  name = 'Pioneer DMH-WT5000NEX — 9-Inch Floating HD Receiver',
  image_url = 'https://usa.pioneer/cdn/shop/files/e2f9d4e6dae43bde6d6b8e364d8feac5155cc9ac.jpg?v=1778107833&width=1200',
  description = $desc$Pioneer DMH-WT5000NEX 9-inch floating screen on a 1-DIN chassis with wired and wireless CarPlay and Android Auto. Specs: 9 in WSVGA 1024 x 600; 14W RMS x 4; 3 pairs of 4V pre-outs; HD Radio; SiriusXM-ready.$desc$
WHERE name LIKE 'Pioneer DMH-WT5000NEX%';

-- Pioneer DMH-WT6000NEX
UPDATE products SET
  name = 'Pioneer DMH-WT6000NEX — 10.1-Inch Floating Multimedia Receiver',
  image_url = 'https://usa.pioneer/cdn/shop/files/745c9938f928eb535fc5f2e9a02512b64dabd2cc.jpg?v=1778106577&width=1000',
  description = $desc$Pioneer 10.1-inch floating HD receiver on a 1-DIN chassis, with the Luminous Bar light. Wireless CarPlay and Android Auto, HD Radio, SiriusXM ready, Alexa. Specs: 10.1 in 1280 x 720 capacitive; 14W RMS x 4 (CTA-2006), 50W peak; 6-channel 4V pre-outs; 13-band EQ; iDatalink Maestro compatible.$desc$
WHERE name LIKE 'Pioneer DMH-WT6000NEX%';

-- Pioneer DMH-WT7600NEX
UPDATE products SET
  name = 'Pioneer DMH-WT7600NEX — 9-Inch Floating Multimedia Receiver',
  image_url = 'https://usa.pioneer/cdn/shop/files/c292a5153f263d7009f234cafae0e54d316c95f5.jpg?v=1778110411&width=1024',
  description = $desc$Pioneer 9-inch floating HD receiver on a 1-DIN chassis, Hi-Res certified with built-in Wi-Fi. Wireless CarPlay and Android Auto, HD Radio, SiriusXM ready, Alexa built-in. Specs: 9.0 in 1280 x 720 capacitive; 14W RMS x 4 (CTA-2006), 50W peak; 6-channel 4V pre-outs; 13-band EQ; dual phone Bluetooth.$desc$
WHERE name LIKE 'Pioneer DMH-WT7600NEX%';

-- Sony XAV-9000ES
UPDATE products SET
  name = 'Sony XAV-9000ES — 6.75-Inch HD Media Receiver',
  image_url = 'https://gentec-intl.com/cdn/shop/files/XAV9000ES_1_1024x.jpg?v=1696557320',
  description = $desc$Sony Mobile ES 2-DIN receiver with a bezel-less 6.75-inch HD screen. Wireless CarPlay and Android Auto, LDAC high-resolution streaming, 192 kHz/24-bit FLAC and DSD playback. Specs: 6.75 in 1280 x 720; 55W x 4 (20W RMS CTA-2006); 5V 3 pre-outs; 14-band EQ; time alignment; USB-C rear; 1.0 kg.$desc$
WHERE name LIKE 'Sony XAV-9000ES%';

-- Sony XAV-9500ES
UPDATE products SET
  name = 'Sony XAV-9500ES — 10.1-Inch Floating Media Receiver',
  image_url = 'https://azelectronics.ca/cdn/shop/products/XAV9500ES_1800x1800.jpg?v=1642997435',
  description = $desc$Sony Mobile ES 10.1-inch floating HD receiver on a single-DIN chassis, with a four-way adjustable mount. Wireless CarPlay and Android Auto, LDAC, Hi-Res Audio, three camera inputs. Specs: 10.1 in 1280 x 720; 55W x 4; 5V 3 pre-outs; 14-band EQ plus 8-band parametric; time alignment; 2.8 kg.$desc$
WHERE name LIKE 'Sony XAV-9500ES%';

-- Sony XAV-AX1000
UPDATE products SET
  name = 'Sony XAV-AX1000 — 6.2-Inch CarPlay Media Receiver',
  image_url = 'https://supercheapauto.com.au/dw/image/v2/BBRV_PRD/on/demandware.static/-/Sites-srg-internal-master-catalog/default/dwb674863a/images/561850/SCA_561850_hi-res.jpg?sw=1000&sh=1000&sm=fit&q=70',
  description = $desc$Sony 6.2-inch 2-DIN media receiver with a rotary volume knob and front USB. Wired Apple CarPlay, Bluetooth hands-free, rear camera input. Specs: 6.2 in 800 x 480 touchscreen; 55W x 4; 3 pre-outs at 2V; 10-band EQ; Extra Bass; no Android Auto; 0.9 kg.$desc$
WHERE name LIKE 'Sony XAV-AX1000%';

-- Sony XAV-AX3200
UPDATE products SET
  name = 'Sony XAV-AX3200 — 6.95-Inch Media Receiver',
  image_url = 'https://ava-audio.com.tw/wp-content/uploads/2021/11/XAV-AX3200_2.jpg',
  description = $desc$Sony 6.95-inch anti-glare 2-DIN receiver with WebLink Cast screen mirroring. Wired CarPlay and Android Auto, Bluetooth, rear camera ready. Specs: 6.95 in 800 x 480; 55W x 4; 3 pre-outs (front, rear, sub); 10-band EQ; Extra Bass; rear USB; A/V input; 1.0 kg.$desc$
WHERE name LIKE 'Sony XAV-AX3200%';

-- Sony XAV-AX3250
UPDATE products SET
  name = 'Sony XAV-AX3250 — 6.95-Inch DAB Media Receiver',
  image_url = 'https://media.ldlc.com/r1600/ld/products/00/05/98/54/LD0005985405.jpg',
  description = $desc$Sony 6.95-inch anti-glare 2-DIN receiver with DAB+ digital radio and WebLink Cast. Wired CarPlay and Android Auto, Bluetooth, A/V input, rear camera ready. Specs: 6.95 in 800 x 480; 55W x 4; 3 pre-outs (front, rear, sub); 10-band EQ; Extra Bass; rear USB; 1.0 kg.$desc$
WHERE name LIKE 'Sony XAV-AX3250%';

-- Sony XAV-AX4000
UPDATE products SET
  name = 'Sony XAV-AX4000 — 6.95-Inch Wireless Media Receiver',
  image_url = 'https://supercheapauto.com.au/dw/image/v2/BBRV_PRD/on/demandware.static/-/Sites-srg-internal-master-catalog/default/dw1744e5cd/images/646528/SCA_646528_hi-res.jpg?sw=1000&sh=1000&sm=fit&q=70',
  description = $desc$Sony 6.95-inch bezel-less HD 2-DIN receiver. Wireless CarPlay and Android Auto, LDAC high-resolution streaming, 14-band EQ and time alignment. Specs: 6.95 in 1280 x 720; 55W x 4; 3 pre-outs (front, rear, sub); rear camera input; USB-C rear; 1.0 kg.$desc$
WHERE name LIKE 'Sony XAV-AX4000%';

-- Sony XAV-AX6000
UPDATE products SET
  name = 'Sony XAV-AX6000 — 6.95-Inch Wireless Media Receiver',
  image_url = 'https://oakflatselectronics.com.au/wp-content/uploads/2024/04/XAVAX6000-image-01-v2.png',
  description = $desc$Sony 6.95-inch HD 2-DIN receiver with a brushed aluminium key panel. Wireless CarPlay and Android Auto, micro-HDMI input, LDAC, 5V pre-outs. Specs: 6.95 in 1280 x 720; 55W x 4 (20W RMS CTA-2006); 5V 3 pre-outs; 14-band EQ; time alignment; rear camera input; 1.0 kg.$desc$
WHERE name LIKE 'Sony XAV-AX6000%';

-- Sony XAV-AX8100
UPDATE products SET
  name = 'Sony XAV-AX8100 — 8.95-Inch Floating Media Receiver',
  image_url = 'https://kawarthatv.com/files/image/attachment/21258/XAVAX8100.jpg',
  description = $desc$Sony 8.95-inch floating display on a single-DIN chassis, with a tilt-adjustable screen. Wired CarPlay and Android Auto, WebLink Cast, HDMI input, gesture control. Specs: 8.95 in 800 x 480 resistive touch; 55W x 4; 3 pre-outs (front, rear, sub); 10-band EQ; rear USB; 2.4 kg.$desc$
WHERE name LIKE 'Sony XAV-AX8100%';

-- Sony XAV-AX8500
UPDATE products SET
  name = 'Sony XAV-AX8500 — 10.1-Inch Floating Media Receiver',
  image_url = 'https://audioexpress.com/wp-content/uploads/2024/04/117484_original_local_1200x1050_v3_converted.webp',
  description = $desc$Sony 10.1-inch floating HD receiver on a single-DIN chassis, with a tilt and swivel mount. Wireless CarPlay and Android Auto, micro-HDMI input, LDAC, three camera inputs. Specs: 10.1 in 1280 x 720; 55W x 4 (20W RMS CTA-2006); 5V 3 pre-outs; 14-band EQ; time alignment; 2.6 kg.$desc$
WHERE name LIKE 'Sony XAV-AX8500%';

-- Nakamichi NAM1610
UPDATE products SET
  name = 'Nakamichi NAM1610 — 7-Inch Double-DIN Multimedia Receiver',
  image_url = 'https://nakamichicaraudio.com/cdn/shop/products/NAM1610.jpg?v=1615444041&width=1200',
  description = $desc$Nakamichi NAM1610 7-inch double-DIN mechless multimedia receiver. Bluetooth hands-free calling and streaming, USB and microSD playback, 1080p video, rear camera input and phone mirror link. Specs: 7 in TFT, 800 x 480; 4 x 50W max; BT 4.0; 4V pre-outs plus 3V sub out; no disc drive; 170 x 96 x 90.5 mm; 0.8 kg.$desc$
WHERE name LIKE 'Nakamichi NAM1610%';

-- Nakamichi NAM1710
UPDATE products SET
  name = 'Nakamichi NAM1710 — 7-Inch Double-DIN Multimedia Receiver',
  image_url = 'https://nakamichicaraudio.com/cdn/shop/products/NAM1710.jpg?v=1620637082&width=1200',
  description = $desc$Nakamichi NAM1710 7-inch double-DIN multimedia receiver with Bluetooth, USB and Android or iPhone mirror link. Specs: 7 in TFT, 800 x 480, 400 nit; 4 x 50W max; BT 4.0; 4V pre-outs; speakers 4-8 ohm; no disc drive; 178 x 100 x 70 mm; 0.8 kg.$desc$
WHERE name LIKE 'Nakamichi NAM1710%';

-- Nakamichi NAM3510-M7
UPDATE products SET
  name = 'Nakamichi NAM3510-M7 — 7-Inch CarPlay and Android Auto Receiver',
  image_url = 'https://nakamichicaraudio.com/cdn/shop/files/GJH_7513.png?v=1723700505&width=1200',
  description = $desc$Nakamichi NAM3510-M7 7-inch mechless receiver with wired Apple CarPlay and Android Auto, front and rear USB, microSD and a built-in DSP. Specs: 7 in TFT, 800 x 480, 500 nit; 4 x 50W max; BT 4.0; 3 x 4V pre-outs; 13-band EQ with time correction; rear camera input; 178 x 100 x 128 mm; 0.9 kg.$desc$
WHERE name LIKE 'Nakamichi NAM3510-M7%';

-- Nakamichi NAM5210-A9
UPDATE products SET
  name = 'Nakamichi NAM5210-A9 — 9-Inch Android Multimedia Receiver',
  image_url = 'https://nakamichicaraudio.com/cdn/shop/products/NAM5210-A9.jpg?v=1614418183&width=1200',
  description = $desc$Nakamichi NAM5210-A9 9-inch floating Android multimedia receiver running Android 9 with built-in Bluetooth and phone mirror link. Specs: 9 in touch display; 4 x 50W max; Android 9.0; BT; FM 87.5-108 MHz; 0.75 kg.$desc$
WHERE name LIKE 'Nakamichi NAM5210-A9%';

-- Nakamichi NAM5510-A10
UPDATE products SET
  name = 'Nakamichi NAM5510-A10 — 10.1-Inch Android Multimedia Receiver',
  image_url = 'https://nakamichicaraudio.com/cdn/shop/products/NAM5510.jpg?v=1626427477&width=1200',
  description = $desc$Nakamichi NAM5510 10.1-inch Android multimedia receiver with wireless Apple CarPlay and Android Auto, GPS, WiFi and 360 camera support. Specs: 10.1 in, 1280 x 720; 4 x 50W max; 2GB RAM and 32GB storage; BT 5.0; 14-band DSP EQ; 4G SIM and hotspot ready; 851 g.$desc$
WHERE name LIKE 'Nakamichi NAM5510-A10%';

-- Soundstream VRN-65HB
UPDATE products SET
  name = 'Soundstream VRN-65HB — 6.2-Inch GPS Navigation Receiver',
  image_url = 'https://soundstream.com/cdn/shop/files/VRN-65HB-GPS-1_6a46ca20-d3ce-4f41-8615-a3982ff7f299.jpg?v=1784228226',
  description = $desc$Soundstream VRN-65HB 6.2-inch double-DIN receiver with iGO Primo GPS navigation, DVD and CD playback and Android PhoneLink mirroring. Specs: 6.2 in capacitive, 800 x 480; 4 x 50W max; BT 4.0; 6-channel pre-outs, front rear and sub; 10-band EQ; backup camera input with 12V trigger.$desc$
WHERE name LIKE 'Soundstream VRN-65HB%';

-- Soundstream VRN-72HB
UPDATE products SET
  name = 'Soundstream VRN-72HB — 7-Inch GPS Navigation Receiver',
  image_url = 'https://soundstream.com/cdn/shop/files/VRN-7HB_fcc53450-b70a-461e-a3cf-1b990554d3b0.jpg?v=1784228261',
  description = $desc$Soundstream VRN-72HB 7-inch double-DIN receiver with iGO Primo GPS navigation, DVD and CD playback, Android PhoneLink and Bluetooth audio. Specs: 7 in, 800 x 480; 4 x 75W max, 40W RMS CTA; 5-channel pre-outs, 4V; front USB and AUX; front and backup camera inputs; steering wheel control ready.$desc$
WHERE name LIKE 'Soundstream VRN-72HB%';

-- Soundstream VRN-85HB
UPDATE products SET
  name = 'Soundstream VRN-85HB — 7-Inch GPS Navigation Receiver',
  image_url = '',
  description = $desc$Soundstream VRN-85HB 7-inch double-DIN receiver with GPS navigation, DVD and CD playback and Bluetooth audio streaming. Specs: 7 in, 800 x 480; 4 x 75W max; 4V pre-outs; USB and AUX inputs; backup camera input; steering wheel control ready.$desc$
WHERE name LIKE 'Soundstream VRN-85HB%';

-- Soundstream VRN-DD7HB
UPDATE products SET
  name = 'Soundstream VRN-DD7HB — Dual 7-Inch Screen Navigation Receiver',
  image_url = 'https://soundstream.com/cdn/shop/files/VRN-DD7HB-open-radio-600x600.png?v=1784229197',
  description = $desc$Soundstream VRN-DD7HB double-DIN receiver with two motorized 7-inch screens, iGO Primo GPS and DVD or CD playback with Android PhoneLink. Specs: 2 x 7 in, 800 x 480; 4 x 50W max; BT 4.0; 6-channel pre-outs; backup camera input with 12V trigger; 178 x 170 x 100 mm; 1.5 kg.$desc$
WHERE name LIKE 'Soundstream VRN-DD7HB%';

-- Voxx ADV105HD
UPDATE products SET
  name = 'Voxx ADV105HD — 10.1-Inch Overhead DVD Monitor',
  image_url = 'https://araautoaccessories.com/wordpress/wp-content/uploads/2025/04/ADVP10_3.png',
  description = $desc$Voxx ADV105HD 10.1-inch overhead flip-down system with built-in DVD player and HDMI inputs for phones and streaming sticks. Specs: 10.1 in LED backlit screen; DVD, CD and MP3 playback; USB media and charging; AV input and output; built-in dome lights; wireless FM modulator.$desc$
WHERE name LIKE 'Voxx ADV105HD%';

-- Voxx ADV125HD
UPDATE products SET
  name = 'Voxx ADV125HD — 12.1-Inch Overhead DVD Monitor',
  image_url = 'https://araautoaccessories.com/wordpress/wp-content/uploads/2014/02/ADVEXL12A_1.png',
  description = $desc$Voxx ADV125HD 12.1-inch overhead monitor with built-in DVD player, two HDMI inputs and a USB reader with charging. Specs: 12.1 in LED, 1280 x 800; DVD and CD player with auto-on; eight video sources; dual-channel IR headphones; 100-channel FM modulator; AV input and output; dome lights.$desc$
WHERE name LIKE 'Voxx ADV125HD%';

-- Voxx ADV85HD
UPDATE products SET
  name = 'Voxx ADV85HD — 8.5-Inch Overhead DVD Monitor',
  image_url = '',
  description = $desc$Voxx ADV85HD 8.5-inch overhead flip-down monitor with built-in DVD player and IR wireless headphones. Specs: 8.5 in TFT, 1440 x 234; DVD, CD and MP3 playback; four source inputs; wireless FM modulator; dome lights; full-function remote.$desc$
WHERE name LIKE 'Voxx ADV85HD%';

-- Clifford 5305X
UPDATE products SET
  name = 'Clifford 5305X — LCD 2-Way Security and Remote Start',
  image_url = 'https://uniquedistinc.com/resources/assets/images/product_images/1643061160.5305X-1.png',
  description = $desc$Clifford 5305X LCD 2-way security and remote start system for automatic cars. Includes an LCD pager remote and a 1-way companion remote. Specs: up to 1/4 mile range; 4 auxiliary channels; onboard remote start relays; Stinger DoubleGuard shock sensor; Revenger 6-tone siren; ESP2 and D2D ports; SmartStart ready.$desc$
WHERE name LIKE 'Clifford 5305X%';

-- Clifford 5706X
UPDATE products SET
  name = 'Clifford 5706X — LCD 2-Way Security and Remote Start',
  image_url = 'https://www.soundoftristate.com/media/catalog/product/5/7/5706x-1_4.jpg',
  description = $desc$Clifford 5706X 2-way security and remote start system with a rechargeable LCD SST pager remote that confirms commands and alarms by text, tone and vibration. Specs: up to 1 mile range; Virtual Tach sensing; D2D and XpressPort; onboard flex relays; manual transmission mode; car finder; Stinger shock sensor; 6-tone siren.$desc$
WHERE name LIKE 'Clifford 5706X%';

-- Clifford 5906X
UPDATE products SET
  name = 'Clifford 5906X — Color OLED 2-Way Security and Remote Start',
  image_url = 'https://www.soundoftristate.com/media/catalog/product/5/9/5906x_1.jpg',
  description = $desc$Clifford 5906X 2-way security and remote start system with a color OLED pager remote and a menu wheel for commands and alerts. Specs: up to 1 mile range; 128 by 128 pixel 65k color display; rechargeable battery with mini-USB; SmartStart ready; shock sensor and siren included; failsafe starter kill.$desc$
WHERE name LIKE 'Clifford 5906X%';

-- Clifford 7756X
UPDATE products SET
  name = 'Clifford 7756X — 2-Way LCD Replacement Remote',
  image_url = 'https://www.soundoftristate.com/media/catalog/product/7/7/7756x_1.jpg',
  description = $desc$Clifford 7756X is a replacement 2-way LCD remote transmitter, not a system. It works with Clifford 3606X, 4606X, 4706X, 5606X and 5706X systems. Specs: up to 1 mile range; large LCD with priority icons and text labels; slim body; rechargeable battery.$desc$
WHERE name LIKE 'Clifford 7756X%';

-- Clifford 7857X
UPDATE products SET
  name = 'Clifford 7857X — 2-Way LED Replacement Remote',
  image_url = 'https://www.access1alarm.com/images/com_eshop/products/7857x-listing.jpg',
  description = $desc$Clifford 7857X is a 2-way LED remote control for select Clifford security and remote start systems; Viper 7858V is the current replacement. Specs: up to 1 mile range; LED command confirmation; rechargeable battery with USB charging; 4 buttons plus AUX; water-resistant style keyring body.$desc$
WHERE name LIKE 'Clifford 7857X%';

-- Compustar CM900-AS
UPDATE products SET
  name = 'Compustar CM900-AS — Remote Start and Security Module',
  image_url = 'https://www.compustar.com/wp-content/uploads/2022/09/CM900-AS.jpeg',
  description = $desc$Compustar CM900-AS is the main remote start and security module used in many Compustar bundles. Specs: supports shock sensor, siren and theft LED; high-current ignition harness with one external relay; BLADE-AL or ADS-AL CA bypass; automatic transmission only; works with DroneMobile; -30 to 80 C.$desc$
WHERE name LIKE 'Compustar CM900-AS%';

-- Compustar CM900-S
UPDATE products SET
  name = 'Compustar CM900-S — Remote Start Module',
  image_url = 'https://www.compustar.com/wp-content/uploads/2022/09/cm900s.jpeg',
  description = $desc$Compustar CM900-S is the remote start and keyless entry module that comes with most Compustar remote start bundles. Specs: 16mA idle draw; BLADE-AL or ADS-AL CA bypass; automatic transmission only; works with DroneMobile; diesel safe; pairs with most Firstech remotes and antennas.$desc$
WHERE name LIKE 'Compustar CM900-S%';

-- Compustar CMDC3
UPDATE products SET
  name = 'Compustar CMDC3 — Remote Start Module with Built-in Bypass',
  image_url = 'https://www.compustar.com/wp-content/uploads/2022/09/cm-dc3.jpeg',
  description = $desc$Compustar CM-DC3 is a universal remote start and keyless entry module with a built-in bypass. Specs: quad CAN interface; hardwire with FT-HRN-DC3 or use an iDatastart ADS T-harness; diesel safe; turbo timer; 3x lock start from the factory remote; DroneMobile ready; automatic only.$desc$
WHERE name LIKE 'Compustar CMDC3%';

-- Compustar CMX
UPDATE products SET
  name = 'Compustar CMX — Remote Start Module with Security Upgrade',
  image_url = 'https://www.compustar.com/wp-content/uploads/2022/09/ft-cmx-hc.jpeg',
  description = $desc$Compustar CM-X is a universal remote start module that can be upgraded to a security system with the FT-ALARMIT-KIT. Specs: 6mA idle draw; manual transmission compatible; BLADE-AL or ADS-AL CA bypass; DroneMobile ready; diesel safe; also sold as FT-CMX-LC and high-current FT-CMX-HC.$desc$
WHERE name LIKE 'Compustar CMX%';

-- Compustar CS2WG15-FM
UPDATE products SET
  name = 'Compustar CS2WG15-FM — 2-Way G15 Remote Start Bundle',
  image_url = 'https://www.compustar.com/wp-content/uploads/2022/09/PRIME-G15-FMX-2WAY@0.75x.jpg',
  description = $desc$Compustar CS2WG15-FM all-in-one remote start bundle built around the 2-way G15 remote. Specs: 2WG15R-FM 4-button 2-way FMX remote up to 3000 ft; 1-way G15 backup remote; CM900 control module; ANT-2WFMX antenna; keyless entry, trunk release and diesel safe; water-resistant remote.$desc$
WHERE name LIKE 'Compustar CS2WG15-FM%';

-- Avital 5105L — Avital Keyless Entry & Remote Start System
UPDATE products SET
  name = 'Avital 5105L — 1-Way Security and Remote Start',
  image_url = 'https://access1alarm.com/images/com_eshop/products/resized/5105L-SYSTEM-800x800.jpg',
  description = $desc$Avital 5105L 1-way security and remote start system. Starts the engine from up to 1,500 feet. Specs: two 4-button 1-way remotes; dual-zone impact sensor; Revenger 6-tone siren; Failsafe starter kill; D2D port; Virtual Tach; XCR onboard relays; timer mode; SmartStart ready.$desc$
WHERE name LIKE 'Avital 5105L — Avital Keyless Entry & Remote Start System%';

-- Avital 5305L — Avital Keyless Entry & Remote Start System
UPDATE products SET
  name = 'Avital 5305L — 2-Way LCD Security and Remote Start',
  image_url = 'https://access1alarm.com/images/com_eshop/products/resized/5305L-SYSTEM-800x800.jpg',
  description = $desc$Avital 5305L 2-way LCD security and remote start system with command confirmation on the LCD remote. Specs: 1,500 ft range; one 2-way LCD 4-button remote; one 1-way 4-button companion; tone and vibrate alerts; dual-zone impact sensor; Revenger siren; Failsafe starter kill; SmartStart ready.$desc$
WHERE name LIKE 'Avital 5305L — Avital Keyless Entry & Remote Start System%';

-- Avital 7143L — Avital Keyless Entry & Remote Start System
UPDATE products SET
  name = 'Avital 7143L — 1-Way 4-Button Remote',
  image_url = 'https://access1alarm.com/images/com_eshop/products/resized/7143l-800x800.jpg',
  description = $desc$Avital 7143L 1-way 4-button replacement remote for select Avital security and remote start systems. Specs: 1-way; 4 buttons for lock, unlock, trunk and start; up to 1/4 mile range; FCC ID EZSDEI474S; CR2016 battery; programming to the vehicle required.$desc$
WHERE name LIKE 'Avital 7143L — Avital Keyless Entry & Remote Start System%';

-- Avital 7145L — Avital Keyless Entry & Remote Start System
UPDATE products SET
  name = 'Avital 7145L — 1-Way 4-Button Remote',
  image_url = '',
  description = $desc$Avital 7145L 1-way 4-button remote supplied with several Avital security and remote start systems. Specs: 1-way; 4 buttons for lock, unlock, trunk and remote start; coin cell battery; programming to the vehicle required. Little public data exists for this older transmitter.$desc$
WHERE name LIKE 'Avital 7145L — Avital Keyless Entry & Remote Start System%';

-- Avital 7345L — Avital Keyless Entry & Remote Start System
UPDATE products SET
  name = 'Avital 7345L — 2-Way LCD 4-Button Remote',
  image_url = 'https://access1alarm.com/images/com_eshop/products/resized/7345l-avital-800x800.jpg',
  description = $desc$Avital 7345L 2-way LCD replacement remote for Avital 3305L and 5305L systems. Specs: 2-way; 4 buttons; backlit LCD with car and status icons; tone and vibrate alerts; up to 1/4 mile range; AAA battery; works with 548T or 6213T antenna; programming required.$desc$
WHERE name LIKE 'Avital 7345L — Avital Keyless Entry & Remote Start System%';

-- Clifford 3105X — Clifford Matrix Security & Remote Start System
UPDATE products SET
  name = 'Clifford 3105X — 1-Way Security System',
  image_url = 'https://shop.santaclaritaautosound.com/cdn/shop/products/clifford_203105x.png?v=1486671680&width=2400',
  description = $desc$Clifford Matrix 3105X 1-way security and keyless entry system. Specs: up to 1/4 mile range; two 4-button 1-way remotes; 3 channels; 2 auxiliary outputs; Stinger DoubleGuard shock sensor; Revenger 6-tone siren; Failsafe starter kill; control center with status LED; no remote start.$desc$
WHERE name LIKE 'Clifford 3105X — Clifford Matrix Security & Remote Start System%';

-- Clifford 3305X — Clifford Matrix Security & Remote Start System
UPDATE products SET
  name = 'Clifford 3305X — 2-Way Security System',
  image_url = 'https://www.eastcaraudio.net/cdn/shop/products/IMG_0637_1024x.jpg?v=1655234332',
  description = $desc$Clifford Matrix 3305X 2-way security and keyless entry system. Specs: up to 1/4 mile range; one 2-way LCD remote; one 4-button 1-way companion; 3 channels; 2 auxiliary outputs; Stinger DoubleGuard shock sensor; Revenger siren; Failsafe starter kill; no remote start.$desc$
WHERE name LIKE 'Clifford 3305X — Clifford Matrix Security & Remote Start System%';

-- Clifford 4105X — Clifford Matrix Security & Remote Start System
UPDATE products SET
  name = 'Clifford 4105X — 1-Way Remote Start System',
  image_url = 'https://shop.santaclaritaautosound.com/cdn/shop/products/clifford_204105x.png?v=1486671906&width=2400',
  description = $desc$Clifford 4105X 1-way remote start and keyless entry system. Specs: up to 1/4 mile range; two 4-button 1-way remotes; onboard remote start relays; horn honk; one auxiliary channel; separate ESP and D2D ports; manual and automatic transmission; SmartStart ready.$desc$
WHERE name LIKE 'Clifford 4105X — Clifford Matrix Security & Remote Start System%';

-- Clifford 4706X — Clifford Matrix Security & Remote Start System
UPDATE products SET
  name = 'Clifford 4706X — 2-Way LCD Remote Start',
  image_url = 'https://shop.santaclaritaautosound.com/cdn/shop/products/clifford_204706x.png?v=1486671688&width=2400',
  description = $desc$Clifford 4706X 2-way LCD remote start system with up to 1 mile SST range. Specs: 4-button LCD remote with priority icons; 20% larger display; rechargeable lithium-ion battery with micro-USB; 4 auxiliary channels; 1-way companion remote; flex relay; manual transmission compatible.$desc$
WHERE name LIKE 'Clifford 4706X — Clifford Matrix Security & Remote Start System%';

-- Clifford 4806X — Clifford Matrix Security & Remote Start System
UPDATE products SET
  name = 'Clifford 4806X — 2-Way LED Remote Start',
  image_url = 'https://shop.santaclaritaautosound.com/cdn/shop/products/clifford_204806x.png?v=1486671691&width=1024',
  description = $desc$Clifford 4806X 2-way LED remote start system with up to 1 mile SST range. Specs: 4-button LED transceiver with command confirmation lights; one 1-way companion remote; 4 auxiliary channels; onboard remote start relays; flex relay; manual transmission compatible; SmartStart ready.$desc$
WHERE name LIKE 'Clifford 4806X — Clifford Matrix Security & Remote Start System%';

-- Compustar CS2WQ900-AS — All-In-One Remote Start & Alarm Bundle
UPDATE products SET
  name = 'Compustar CS2WQ900-AS — 2-Way LCD Remote Start and Alarm Bundle',
  image_url = 'https://www.compustar.com/wp-content/uploads/2022/08/cs2wq900-as_bundle-image-1.jpg',
  description = $desc$Compustar CS2WQ900-AS all-in-one 2-way remote start and alarm bundle. Includes Q9 LCD remote, backup 1-way G15 remote, CM900-AS module, shock and tilt sensor, 105 dB siren and starter-kill relay. Specs: 3000 ft max range; 2-way full-color LCD; keyless entry; diesel safe; temperature sensor; OEM alarm control.$desc$
WHERE name LIKE 'Compustar CS2WQ900-AS — All-In-One Remote Start & Alarm Bundle%';

-- Compustar CS2WT12-SS — All-In-One Remote Start & Alarm Bundle
UPDATE products SET
  name = 'Compustar CS2WT12-SS — 2-Way LCD Remote Kit with LTE Module',
  image_url = 'https://www.compustar.com/wp-content/uploads/2019/09/PRO-RFX-T12-family-1.jpg',
  description = $desc$Compustar T12 RFX bundle adds a 2-way LCD remote and LTE module to any Compustar system. Includes the 2WT12-SS LCD remote and Drone X1-LTE module for phone control. Specs: up to 3000 ft FMX range; 2-way LCD confirmation; smartphone control; works with all Compustar remote start and security systems.$desc$
WHERE name LIKE 'Compustar CS2WT12-SS — All-In-One Remote Start & Alarm Bundle%';

-- Compustar CS2WT13-SF — All-In-One Remote Start & Alarm Bundle
UPDATE products SET
  name = 'Compustar CS2WT13-SF — PRO T13 3-Mile Remote Kit with LTE',
  image_url = 'https://www.compustar.com/wp-content/uploads/2020/10/T13-family.webp',
  description = $desc$Compustar PRO T13 RFX bundle. Full-color LCD remote with proximity unlock plus Drone X1-LTE module for phone control. Specs: up to 3 miles range; USB rechargeable; IPX-7 waterproof; 2-way LCD; works with all Compustar systems; 3-year remote warranty.$desc$
WHERE name LIKE 'Compustar CS2WT13-SF — All-In-One Remote Start & Alarm Bundle%';

-- Compustar CS4900-S — All-In-One Remote Start & Alarm Bundle
UPDATE products SET
  name = 'Compustar CS4900-S — 2-Way LED Remote Start Bundle',
  image_url = 'https://b2903463.assetcdn.net/2.0/2903463/wp-content/uploads/2017/10/lt-cs4900-s-main-2.jpg',
  description = $desc$Compustar CS4900-S all-in-one 2-way remote start bundle with 2-way LED remote, backup 1-way remote and CM900-S control module. Specs: 3000 ft max range; keyless entry; lock, unlock and trunk release; diesel safe; 1-year remote and limited lifetime system warranty.$desc$
WHERE name LIKE 'Compustar CS4900-S — All-In-One Remote Start & Alarm Bundle%';

-- Compustar CS4905-S — All-In-One Remote Start & Alarm Bundle
UPDATE products SET
  name = 'Compustar CS4905-S — 2-Way Remote Start Bundle with Bypass',
  image_url = 'https://www.compustar.com/wp-content/uploads/2018/09/CS4905-S-KIT-main-1.jpg',
  description = $desc$Compustar CS4905-S all-in-one 2-way remote start bundle with a universal control module that has a built-in bypass. Includes 2-way G15 LED remote, backup 1-way remote and CM-DC3 module. Specs: 3000 ft max range; 2-way LED confirmation; keyless entry; 3X lock start from the factory remote; diesel safe.$desc$
WHERE name LIKE 'Compustar CS4905-S — All-In-One Remote Start & Alarm Bundle%';

-- Compustar CS7900-AS — All-In-One Remote Start & Alarm Bundle
UPDATE products SET
  name = 'Compustar CS7900-AS — 2-Way LCD Remote Start and Alarm Bundle',
  image_url = 'https://www.compustar.com/wp-content/uploads/2017/10/CS7900-AS-main-1.jpg',
  description = $desc$Compustar CS7900-AS all-in-one 2-way remote start and alarm bundle. Includes T9 LCD remote, CM900-AS module, shock sensor and siren. Specs: 3000 ft max range; 2-way LCD confirmation; keyless entry; alarm with impact sensor; diesel safe; backup 1-way remote included.$desc$
WHERE name LIKE 'Compustar CS7900-AS — All-In-One Remote Start & Alarm Bundle%';

-- Compustar CS8920-AS — All-In-One Remote Start & Alarm Bundle
UPDATE products SET
  name = 'Compustar CS8920-AS — 2-Way Color LCD Remote Start and Alarm',
  image_url = 'https://www.compustar.com/wp-content/uploads/2024/09/CS8920-AS.jpg',
  description = $desc$Compustar CS8920-AS all-in-one 2-way remote start and alarm bundle. Includes full-color Q9 LCD remote, backup 1-way G17 remote, CM900-AS module, shock and tilt sensor, 105 dB siren and security LED. Specs: 3000 ft max range; OEM alarm control; diesel safe.$desc$
WHERE name LIKE 'Compustar CS8920-AS — All-In-One Remote Start & Alarm Bundle%';

-- Compustar CS925-S — All-In-One Remote Start & Alarm Bundle
UPDATE products SET
  name = 'Compustar CS925-S — 1-Way Remote Start Bundle',
  image_url = 'https://www.compustar.com/wp-content/uploads/2019/10/CS925-S-main1-1.jpg',
  description = $desc$Compustar CS925-S all-in-one 1-way remote start bundle with two 4-button remotes and the CM900-S module. Specs: 1500 ft max range; 1-way remotes; keyless entry; diesel safe; Blade bypass ready, bypass module sold separately.$desc$
WHERE name LIKE 'Compustar CS925-S — All-In-One Remote Start & Alarm Bundle%';

-- Compustar CSX1-LTE — All-In-One Remote Start & Alarm Bundle
UPDATE products SET
  name = 'Compustar CSX1-LTE — Remote Start Bundle with Drone LTE Module',
  image_url = 'https://www.compustar.com/wp-content/uploads/2019/10/CSX4900-S-main-1.jpg',
  description = $desc$Compustar all-in-one remote start bundle with the Drone X1-LTE module for unlimited-range phone control and GPS tracking. Pairs with the CM900 control module and a 2-way remote. Specs: LTE and GPS module; start, lock and unlock from the phone; GPS car finder; 30-day Drone trial then subscription.$desc$
WHERE name LIKE 'Compustar CSX1-LTE — All-In-One Remote Start & Alarm Bundle%';

-- Autostart AS-1774 — Autostart Remote Starter & 2-Way Transmitter
UPDATE products SET
  name = 'Autostart AS-1774 — 1-Way Remote Starter',
  image_url = 'https://web.archive.org/web/20181212094139im_/http://autostart.ca/Images/Products/Large/AS-1774SR_large.png',
  description = $desc$Autostart AS-1774SR 1-way remote start system for automatic or manual transmission. Two 5-button transmitters, 433 MHz monopole receiver with blue status LED. Specs: up to 1,800 ft / 550 m range; 2 auxiliary outputs; idle, turbo and valet modes; starter kill; SmartStart ready.$desc$
WHERE name LIKE 'Autostart AS-1774 — Autostart Remote Starter & 2-Way Transmitter%';

-- Autostart AS-1780 — Autostart Remote Starter & 2-Way Transmitter
UPDATE products SET
  name = 'Autostart AS-1780 — 1-Way Remote Starter with 3000 ft Range',
  image_url = 'https://web.archive.org/web/20181212014835im_/http://autostart.ca/Images/Products/Large/AS-1780_large.png',
  description = $desc$Autostart AS-1780 1-way remote start system. Two 5-button super slim transmitters and a monopole antenna with blue LED. Specs: up to 3,000 ft / 900 m range; 3 auxiliary outputs; multi-car operation; built-in basic alarm; virtual tach; manual or automatic transmission.$desc$
WHERE name LIKE 'Autostart AS-1780 — Autostart Remote Starter & 2-Way Transmitter%';

-- Autostart AS-2381TW — Autostart Remote Starter & 2-Way Transmitter
UPDATE products SET
  name = 'Autostart AS-2381TW — 2-Way LED Remote Starter',
  image_url = 'https://web.archive.org/web/20181211192633im_/http://autostart.ca/Images/Products/Large/AS-2386TWS_large.png',
  description = $desc$Autostart AS-2381TW 2-way LED remote start system with audio and visual command confirmation. Specs: up to 4,000 ft range; 2-way 5-button FM LED transmitter; 3 auxiliary outputs; multi-car operation; built-in basic alarm; SmartStart compatible.$desc$
WHERE name LIKE 'Autostart AS-2381TW — Autostart Remote Starter & 2-Way Transmitter%';

-- Autostart AS-2482TW — Autostart Remote Starter & 2-Way Transmitter
UPDATE products SET
  name = 'Autostart AS-2482TW — 2-Way LCD Remote Starter',
  image_url = 'https://web.archive.org/web/20181211130841im_/http://autostart.ca/Images/Products/Large/AS-2482TWS_large.png',
  description = $desc$Autostart AS-2482TWS 2-way LCD remote start system. One 5-button SST LCD transmitter with micro USB charger and one 1-way companion. Specs: up to 5,200 ft / 1,585 m; 3 auxiliary outputs; multi-car; built-in OEM style alarm; English French Spanish menu; rechargeable LCD remote.$desc$
WHERE name LIKE 'Autostart AS-2482TW — Autostart Remote Starter & 2-Way Transmitter%';

-- Autostart AS-6880TW — Autostart Remote Starter & 2-Way Transmitter
UPDATE products SET
  name = 'Autostart AS-6880TW — 2-Way LCD Remote Start and Security',
  image_url = 'https://web.archive.org/web/20190108204413im_/http://autostart.ca/Images/Products/Large/AS-6880TWS_large.png',
  description = $desc$Autostart AS-6880TWS 2-way LCD remote start and security system. LCD transmitter plus 1-way companion, shock sensor and 110 dB siren. Specs: up to 5,200 ft; dual stage shock sensor; 6-tone siren; 2 auxiliary outputs; multi-car operation; SmartStart compatible.$desc$
WHERE name LIKE 'Autostart AS-6880TW — Autostart Remote Starter & 2-Way Transmitter%';

-- Autostart AS-D200 — Autostart Remote Starter & 2-Way Transmitter
UPDATE products SET
  name = 'Autostart AS-D200 — Digital Remote Start Module',
  image_url = 'https://web.archive.org/web/20190702190111im_/http://www.autostart.ca/Images/Products/Large/AS-D200_large.png',
  description = $desc$Autostart ASD200 digital remote start module. Works with any Signature Series transmitter kit or as an OEM 3x lock start. Specs: multi-bus and OBD2 connectivity; external relay pack optional (MC501); 3x lock start; web configurable; SmartStart ready; T-harness required.$desc$
WHERE name LIKE 'Autostart AS-D200 — Autostart Remote Starter & 2-Way Transmitter%';

-- Autostart AS-D600 — Autostart Remote Starter & 2-Way Transmitter
UPDATE products SET
  name = 'Autostart AS-D600 — Digital Remote Start and Security Module',
  image_url = 'https://web.archive.org/web/20190702190202im_/http://autostart.ca/Images/Products/Large/AS-D600_large.png',
  description = $desc$Autostart ASD600 digital remote start and security module. Same platform as the ASD200, with a shock sensor and a siren added. Specs: multi-bus and OBD2 connectivity; 3x lock start; works with Signature Series transmitter kits; SmartStart ready; T-harness required.$desc$
WHERE name LIKE 'Autostart AS-D600 — Autostart Remote Starter & 2-Way Transmitter%';

-- Autostart AS-RFS1554 — Autostart Remote Starter & 2-Way Transmitter
UPDATE products SET
  name = 'Autostart AS-RFS1554 — 1-Way Signature Series RF System',
  image_url = 'https://web.archive.org/web/20190108050115im_/http://autostart.ca/Images/Products/Large/AS-RFS1554_large.png',
  description = $desc$Autostart AS-RFS1554 Signature Series 1-way RF system. One 5-button SST transmitter and a 2-way antenna, to add remote control to a remote start ready module. Specs: up to 5,200 ft range; spread spectrum technology; AES encryption; button command confirmation.$desc$
WHERE name LIKE 'Autostart AS-RFS1554 — Autostart Remote Starter & 2-Way Transmitter%';

-- Autostart AS-RA2381 — Autostart Remote Starter & 2-Way Transmitter
UPDATE products SET
  name = 'Autostart AS-RA2381 — 2-Way Remote and Antenna Kit',
  image_url = 'https://web.archive.org/web/20181211192633im_/http://autostart.ca/Images/Products/Large/AS-2386TWS_large.png',
  description = $desc$Autostart AS-RA2381 2-way remote and antenna kit for the AS-2381TW FM system. Adds a spare 2-way transmitter and the matching antenna to an installed system. Specs: 2-way FM; ASRF-3515FBK style LED transmitter; two CR2016 cells; antenna included.$desc$
WHERE name LIKE 'Autostart AS-RA2381 — Autostart Remote Starter & 2-Way Transmitter%';

-- Autostart AS-RA2482 — Autostart Remote Starter & 2-Way Transmitter
UPDATE products SET
  name = 'Autostart AS-RA2482 — 2-Way LCD Remote and Antenna Kit',
  image_url = 'https://web.archive.org/web/20181211130841im_/http://autostart.ca/Images/Products/Large/AS-2482TWS_large.png',
  description = $desc$Autostart AS-RA2482 2-way remote and antenna kit for the AS-2482TWS system. Adds a spare 2-way LCD transmitter and the matching antenna. Specs: 2-way FM SST; 5-button LCD transmitter; rechargeable battery; antenna included.$desc$
WHERE name LIKE 'Autostart AS-RA2482 — Autostart Remote Starter & 2-Way Transmitter%';

-- Autostart AS1774 — Autostart Remote Start System
UPDATE products SET
  name = 'Autostart AS1774 — 1-Way Remote Start with Two 5-Button Remotes',
  image_url = 'https://automob.ca/WEBIMAGES/AUTOSTART/AS1774SR.jpg',
  description = $desc$Autostart AS1774 1-way remote start system with two 5-button transmitters. Works on automatic or manual transmission. Specs: up to 1,800 ft range; monopole antenna with red LED; 3 auxiliary outputs; multi-car operation; built-in basic OEM-style alarm; Safe Start, Swap Start and valet modes; SmartStart compatible.$desc$
WHERE name LIKE 'Autostart AS1774 — Autostart Remote Start System%';

-- Autostart AS2381TW — Autostart Remote Start System
UPDATE products SET
  name = 'Autostart AS2381TW — 2-Way LED Remote Start System',
  image_url = 'https://automob.ca/WEBIMAGES/AUTOSTART/AS2381TW.jpg',
  description = $desc$Autostart AS2381TW 2-way FM LED remote start system with a super slim 5-button remote. Specs: up to 4,000 ft range; button illumination and audible confirmation; HDX technology; monopole antenna with blue LED; multi-car operation; 3 auxiliary outputs; built-in basic OEM-style alarm; Virtual Tach.$desc$
WHERE name LIKE 'Autostart AS2381TW — Autostart Remote Start System%';

-- Autostart AS2482TW — Autostart Remote Start System
UPDATE products SET
  name = 'Autostart AS2482TW — 2-Way LCD Remote Start with Companion Remote',
  image_url = 'https://automob.ca/WEBIMAGES/AUTOSTART/AS2482TWS.jpg',
  description = $desc$Autostart AS2482TW 2-way LCD remote start system with a 5-button LCD remote and a 1-way companion remote. Specs: up to 1 mile range; alphanumeric and icon LCD; 8 backlight colors; HDX technology; 3 auxiliary outputs; multi-car operation; built-in basic alarm; rechargeable over mini USB.$desc$
WHERE name LIKE 'Autostart AS2482TW — Autostart Remote Start System%';

-- Autostart ASD200 — Autostart Remote Start System
UPDATE products SET
  name = 'Autostart ASD200 — Digital Remote Start Module',
  image_url = 'https://automob.ca/WEBIMAGES/AUTOSTART/ASD200.jpg',
  description = $desc$Autostart ASD200 digital remote start module. Start with 3x lock on the OEM remote, or add an Autostart Signature Series RF kit. Specs: OBD2 and multi-bus data; SmartStart ready; external relay pack option MC501; web configurable; fits automatic and manual transmission.$desc$
WHERE name LIKE 'Autostart ASD200 — Autostart Remote Start System%';

-- Autostart ASD600 — Autostart Remote Start System
UPDATE products SET
  name = 'Autostart ASD600 — Digital Remote Start and Security Module',
  image_url = 'https://automob.ca/WEBIMAGES/AUTOSTART/ASD200.jpg',
  description = $desc$Autostart ASD600 digital remote start and security module, same platform as ASD200 with added shock sensor and siren. Specs: 3x lock start; OBD2 and multi-bus data; SmartStart ready; external relay pack option MC501; Signature Series RF kit ready. Photo shows the shared ASD200 family module.$desc$
WHERE name LIKE 'Autostart ASD600 — Autostart Remote Start System%';

-- Autostart ASRFS1554 — Autostart Remote Start System
UPDATE products SET
  name = 'Autostart ASRFS1554 — Digital Remote Start System with RF Kit',
  image_url = 'https://automob.ca/WEBIMAGES/AUTOSTART/AS-RFS1554.jpg',
  description = $desc$Autostart ASRFS1554 digital remote start system. Use it as an OEM 3x lock start or add an Autostart Signature Series transmitter kit. Specs: digital module with OBD2 data; SmartStart ready; Signature Series RF kits reach up to 5,200 ft; T-harness needed for the vehicle.$desc$
WHERE name LIKE 'Autostart ASRFS1554 — Autostart Remote Start System%';

-- Avital 3100LX — Avital Keyless Entry & Remote Start System
UPDATE products SET
  name = 'Avital 3100LX — 1-Way Security System with Keyless Entry',
  image_url = 'https://progressivedistribution.net/media/catalog/product/cache/3726165026be406ea18353b69caf4d64/3/1/3100_1.png',
  description = $desc$Avital 3100LX 1-way security system with keyless entry and two 4-button remotes. Specs: up to 1,500 ft range; dual-zone impact sensor; fault-proof starter interrupt; Warn-Away and Nuisance Prevention; six-tone siren; AUX outputs; Bitwriter programmable.$desc$
WHERE name LIKE 'Avital 3100LX — Avital Keyless Entry & Remote Start System%';

-- Avital 3305L — Avital Keyless Entry & Remote Start System
UPDATE products SET
  name = 'Avital 3305L — 2-Way LCD Security System',
  image_url = 'https://electroeshop.com/cdn/shop/files/61zVaSxWJ1L.jpg?v=1762482163&width=1400',
  description = $desc$Avital 3305L 2-way LCD security system with one LCD remote and one 4-button 1-way remote. Specs: up to 1,500 ft range; backlit LCD with tone and vibe modes and Zone ID; dual-zone impact sensor; starter interrupt; Revenger six-tone siren; SmartStart compatible.$desc$
WHERE name LIKE 'Avital 3305L — Avital Keyless Entry & Remote Start System%';

-- Avital 4105L — Avital Keyless Entry & Remote Start System
UPDATE products SET
  name = 'Avital 4105L — 1-Way Remote Start with Keyless Entry',
  image_url = 'https://mickeyshorr.com/images/thumbs/001/0014367_avital-4105l.jpeg',
  description = $desc$Avital 4105L 1-way remote start with keyless entry and two 4-button remotes. Controls lock, unlock, trunk release and remote start. Specs: up to 1,500 ft range; Superhet HX receiver; Virtual Tach; onboard start relays; D2D port; timer mode; SmartStart compatible.$desc$
WHERE name LIKE 'Avital 4105L — Avital Keyless Entry & Remote Start System%';

-- Avital 4115L — Avital Keyless Entry & Remote Start System
UPDATE products SET
  name = 'Avital 4115L — 1-Way Remote Start with Two Micro Remotes',
  image_url = 'https://cdn11.bigcommerce.com/s-tp6488kur7/images/stencil/1280x1280/products/129/424/4115L__08224.1677784925.png?c=1',
  description = $desc$Avital 4115L 1-way remote start with two micro 1-button remotes, built for cars that keep keyless entry in the OEM key. Specs: up to 1,500 ft range; unlock while running; Superhet HX receiver; Virtual Tach; onboard start relays; D2D port; SmartStart compatible.$desc$
WHERE name LIKE 'Avital 4115L — Avital Keyless Entry & Remote Start System%';

-- iDatalink ADS-THR-HA4
UPDATE products SET
  name = 'iDatalink ADS-THR-HA4 — Legacy Honda T-Harness',
  image_url = '',
  description = $desc$Honda/Acura T-harness part number. iDatalink does not list ADS-THR-HA4 in its current T-harness line, so fitment is unconfirmed. Current Honda parts are HA2 and HA3 for standard key and HA6, HA7, HA8 and HA10 for push-to-start. Specs: factory-fit T-harness; plugs into factory connectors; works with iDatastart HCX and select Firstech, Flashlogic, Omegalink and Orbit systems.$desc$
WHERE name LIKE 'iDatalink ADS-THR-HA4%';

-- iDatalink ADS-THR-HA8
UPDATE products SET
  name = 'iDatalink ADS-THR-HA8 — Honda Push-to-Start T-Harness',
  image_url = 'https://images.idatalink.com/content-management/product/web-200-png/7xvQp5R4gR.png',
  description = $desc$Official iDatalink T-harness for select Honda push-to-start models 2016 and up. Plugs straight into the factory connectors with little or no analog wiring. Specs: Honda push-to-start 2016 and up; factory-fit T-harness; no splicing in most cars; works with select iDatastart, Firstech, Flashlogic, Omegalink and Orbit remote start systems.$desc$
WHERE name LIKE 'iDatalink ADS-THR-HA8%';

-- iDatalink ADS-THR-HK1
UPDATE products SET
  name = 'iDatalink ADS-THR-HK1 — Legacy Hyundai Kia T-Harness',
  image_url = '',
  description = $desc$Hyundai/Kia T-harness part number. iDatalink does not list ADS-THR-HK1 in its current T-harness line, so fitment is unconfirmed. Current Hyundai/Kia parts run from HK3 to HK9, with HK5 for standard key models from 2006. Specs: factory-fit T-harness; plugs into factory connectors; works with iDatastart HCX and select Firstech, Flashlogic, Omegalink and Orbit systems.$desc$
WHERE name LIKE 'iDatalink ADS-THR-HK1%';

-- iDatalink ADS-THR-HK2
UPDATE products SET
  name = 'iDatalink ADS-THR-HK2 — Legacy Hyundai Kia T-Harness',
  image_url = '',
  description = $desc$Hyundai/Kia T-harness part number. iDatalink does not list ADS-THR-HK2 in its current T-harness line, so fitment is unconfirmed. Current Hyundai/Kia parts run from HK3 to HK9, with HK5 for standard key models from 2006. Specs: factory-fit T-harness; plugs into factory connectors; works with iDatastart HCX and select Firstech, Flashlogic, Omegalink and Orbit systems.$desc$
WHERE name LIKE 'iDatalink ADS-THR-HK2%';

-- iDatalink ADS-THR-MA1
UPDATE products SET
  name = 'iDatalink ADS-THR-MA1 — Legacy Mazda T-Harness',
  image_url = '',
  description = $desc$Mazda T-harness part number. iDatalink does not list ADS-THR-MA1 in its current T-harness line, so fitment is unconfirmed. The current Mazda parts are MA3 for push-to-start models from 2013 and MA6. Specs: factory-fit T-harness; plugs into factory connectors; works with iDatastart HCX and select Firstech, Flashlogic, Omegalink and Orbit systems.$desc$
WHERE name LIKE 'iDatalink ADS-THR-MA1%';

-- iDatalink ADS-THR-MA3
UPDATE products SET
  name = 'iDatalink ADS-THR-MA3 — Mazda Push-to-Start T-Harness',
  image_url = 'https://images.idatalink.com/content-management/product/web-200-png/NxAZdrq4Ke.png',
  description = $desc$Official iDatalink T-harness for select Mazda push-to-start models from 2013 and up. Plugs straight into the factory connectors with little or no analog wiring. Specs: Mazda push-to-start 2013 and up; factory-fit T-harness; no splicing in most cars; works with select iDatastart, Firstech, Flashlogic, Omegalink and Orbit remote start systems.$desc$
WHERE name LIKE 'iDatalink ADS-THR-MA3%';

-- iDatalink ADS-THR-NI1
UPDATE products SET
  name = 'iDatalink ADS-THR-NI1 — Legacy Nissan Infiniti T-Harness',
  image_url = '',
  description = $desc$Nissan/Infiniti T-harness part number. iDatalink does not list ADS-THR-NI1 in its current T-harness line, so fitment is unconfirmed. Current Nissan parts are NI3 and NI5 for push-to-start, NI4 for standard key from 2004 and NI10 for push-to-start from 2018. Specs: factory-fit T-harness; plugs into factory connectors; works with select Firstech, Flashlogic, Omegalink and Orbit systems.$desc$
WHERE name LIKE 'iDatalink ADS-THR-NI1%';

-- iDatalink ADS-THR-NI3
UPDATE products SET
  name = 'iDatalink ADS-THR-NI3 — Nissan Infiniti Push-to-Start T-Harness',
  image_url = 'https://images.idatalink.com/content-management/product/web-200-png/Ly9ZWLBQe2.png',
  description = $desc$Official iDatalink T-harness for select Nissan and Infiniti push-to-start models from 2013 and up. Plugs straight into the factory connectors with little or no analog wiring. Specs: Nissan/Infiniti push-to-start 2013 and up; factory-fit T-harness; no splicing in most cars; works with select iDatastart, Firstech, Flashlogic, Omegalink and Orbit remote start systems.$desc$
WHERE name LIKE 'iDatalink ADS-THR-NI3%';

-- iDatalink ADS-THR-NI4
UPDATE products SET
  name = 'iDatalink ADS-THR-NI4 — Nissan Infiniti Standard-Key T-Harness',
  image_url = 'https://images.idatalink.com/content-management/product/web-200-png/PAw46eKQ9b.png',
  description = $desc$Official iDatalink T-harness for select Nissan and Infiniti standard key models from 2004 and up. Plugs straight into the factory connectors with little or no analog wiring. Specs: Nissan/Infiniti standard key 2004 and up; factory-fit T-harness; no splicing in most cars; works with select iDatastart, Firstech, Flashlogic, Omegalink and Orbit remote start systems.$desc$
WHERE name LIKE 'iDatalink ADS-THR-NI4%';

-- iDatalink ADS-THR-NI8
UPDATE products SET
  name = 'iDatalink ADS-THR-NI8 — Legacy Nissan Infiniti T-Harness',
  image_url = '',
  description = $desc$Nissan/Infiniti T-harness part number. iDatalink does not list ADS-THR-NI8 in its current T-harness line, so fitment is unconfirmed. Current Nissan parts are NI3 and NI5 for push-to-start, NI4 for standard key from 2004 and NI10 for push-to-start from 2018. Specs: factory-fit T-harness; plugs into factory connectors; works with select Firstech, Flashlogic, Omegalink and Orbit systems.$desc$
WHERE name LIKE 'iDatalink ADS-THR-NI8%';

-- iDatalink ADS-THR-FO3 — Plug-and-Play Vehicle Remote Start T-Harness
UPDATE products SET
  name = 'iDatalink ADS-THR-FO3 — Ford Factory-Fit T-Harness',
  image_url = '',
  description = $desc$Factory-fit T-harness for select Ford vehicles. It plugs into the factory connectors so a remote start module needs little or no analog wiring. Specs: brand Ford; works with iDatastart DC3 and DCX modules; exact years and models must be checked in the iDatalink fitment chart; module sold separately.$desc$
WHERE name LIKE 'iDatalink ADS-THR-FO3 — Plug-and-Play Vehicle Remote Start T-Harness%';

-- iDatalink ADS-THR-GM1 — Plug-and-Play Vehicle Remote Start T-Harness
UPDATE products SET
  name = 'iDatalink ADS-THR-GM1 — GM Factory-Fit T-Harness',
  image_url = '',
  description = $desc$Factory-fit T-harness for select GM vehicles. It plugs into the factory connectors so a remote start module needs little or no analog wiring. Specs: brand GM; works with iDatastart DC3 and DCX modules; exact years and models must be checked in the iDatalink fitment chart; module sold separately.$desc$
WHERE name LIKE 'iDatalink ADS-THR-GM1 — Plug-and-Play Vehicle Remote Start T-Harness%';

-- iDatalink ADS-THR-GM10 — Plug-and-Play Vehicle Remote Start T-Harness
UPDATE products SET
  name = 'iDatalink ADS-THR-GM10 — GM Full-Size T-Harness 2006+',
  image_url = 'https://images.idatalink.com/content-management/product/web-200-png/BrKEj8MQDb.png',
  description = $desc$iDatalink ADS-THR-GM10 factory fit T-harness for select GM steering-wheel-control full-size models 2006 and up. It plugs straight into the factory connectors. Specs: brand GM; fits select Buick, Cadillac, Chevrolet and GMC full-size models 2006 and up; works with iDatastart DC3 and DCX modules; little to no analog connections; module sold separately.$desc$
WHERE name LIKE 'iDatalink ADS-THR-GM10 — Plug-and-Play Vehicle Remote Start T-Harness%';

-- iDatalink ADS-THR-GM2 — Plug-and-Play Vehicle Remote Start T-Harness
UPDATE products SET
  name = 'iDatalink ADS-THR-GM2 — GM SWC T-Harness 2004-2012',
  image_url = 'https://images.idatalink.com/content-management/product/web-200-png/N7vExkO4JL.png',
  description = $desc$iDatalink ADS-THR-GM2 factory fit T-harness for select GM steering-wheel-control models 2004 to 2012. It plugs straight into the factory connectors. Specs: brand GM; years 2004 to 2012; works with iDatastart DC3 and DCX modules; little to no analog connections; module sold separately.$desc$
WHERE name LIKE 'iDatalink ADS-THR-GM2 — Plug-and-Play Vehicle Remote Start T-Harness%';

-- iDatalink ADS-THR-GM4 — Plug-and-Play Vehicle Remote Start T-Harness
UPDATE products SET
  name = 'iDatalink ADS-THR-GM4 — GM Factory-Fit T-Harness',
  image_url = '',
  description = $desc$Factory-fit T-harness for select GM vehicles. It plugs into the factory connectors so a remote start module needs little or no analog wiring. Specs: brand GM; works with iDatastart DC3 and DCX modules; exact years and models must be checked in the iDatalink fitment chart; module sold separately.$desc$
WHERE name LIKE 'iDatalink ADS-THR-GM4 — Plug-and-Play Vehicle Remote Start T-Harness%';

-- iDatalink ADS-THR-GM5 — Plug-and-Play Vehicle Remote Start T-Harness
UPDATE products SET
  name = 'iDatalink ADS-THR-GM5 — GM Factory-Fit T-Harness',
  image_url = '',
  description = $desc$Factory-fit T-harness for select GM vehicles. It plugs into the factory connectors so a remote start module needs little or no analog wiring. Specs: brand GM; works with iDatastart DC3 and DCX modules; exact years and models must be checked in the iDatalink fitment chart; module sold separately.$desc$
WHERE name LIKE 'iDatalink ADS-THR-GM5 — Plug-and-Play Vehicle Remote Start T-Harness%';

-- iDatalink ADS-THR-GM7 — Plug-and-Play Vehicle Remote Start T-Harness
UPDATE products SET
  name = 'iDatalink ADS-THR-GM7 — GM Flip-Key T-Harness 2010+',
  image_url = 'https://images.idatalink.com/content-management/product/web-200-png/gov4JgkEz3.png',
  description = $desc$iDatalink ADS-THR-GM7 factory fit T-harness for select GM flip-key and standard key models 2010 and up. It plugs straight into the factory connectors. Specs: brand GM; years 2010 and up; works with iDatastart DC3 and DCX modules; little to no analog connections; replaced by ADS-THR-GM12; module sold separately.$desc$
WHERE name LIKE 'iDatalink ADS-THR-GM7 — Plug-and-Play Vehicle Remote Start T-Harness%';

-- iDatalink ADS-THR-HA10 — Plug-and-Play Vehicle Remote Start T-Harness
UPDATE products SET
  name = 'iDatalink ADS-THR-HA10 — Honda Acura Push-Start T-Harness',
  image_url = 'https://images.idatalink.com/content-management/product/web-200-png/qMPZwDoQoy.png',
  description = $desc$iDatalink ADS-THR-HA10 factory fit T-harness for select Honda and Acura push-to-start models 2014 and up. It plugs straight into the factory connectors. Specs: brand Honda and Acura; push-to-start models 2014 and up; works with the iDatastart HCX control module; little to no analog connections; module sold separately.$desc$
WHERE name LIKE 'iDatalink ADS-THR-HA10 — Plug-and-Play Vehicle Remote Start T-Harness%';

-- iDatalink ADS-THR-HA2 — Plug-and-Play Vehicle Remote Start T-Harness
UPDATE products SET
  name = 'iDatalink ADS-THR-HA2 — Honda Acura Key T-Harness 2001+',
  image_url = 'https://images.idatalink.com/content-management/product/web-200-png/6OW4AgaZR7.png',
  description = $desc$iDatalink ADS-THR-HA2 factory fit T-harness for select Honda and Acura standard key models from 2001 and up. It plugs straight into the factory connectors. Specs: brand Honda and Acura; standard key models 2001 and up; works with iDatastart DC3 and DCX modules; little to no analog connections; module sold separately.$desc$
WHERE name LIKE 'iDatalink ADS-THR-HA2 — Plug-and-Play Vehicle Remote Start T-Harness%';

-- iDatalink ADS-THR-HA3 — Plug-and-Play Vehicle Remote Start T-Harness
UPDATE products SET
  name = 'iDatalink ADS-THR-HA3 — Honda Acura Key T-Harness 2008+',
  image_url = 'https://images.idatalink.com/content-management/product/web-200-png/LqGQVJKQ8B.png',
  description = $desc$iDatalink ADS-THR-HA3 factory fit T-harness for select Honda and Acura standard key models from 2008 and up. It plugs straight into the factory connectors. Specs: brand Honda and Acura; standard key models 2008 and up; works with iDatastart DC3 and DCX modules; little to no analog connections; module sold separately.$desc$
WHERE name LIKE 'iDatalink ADS-THR-HA3 — Plug-and-Play Vehicle Remote Start T-Harness%';

-- iDatalink ADS-THR-AU1 — Plug-and-Play Vehicle Remote Start T-Harness
UPDATE products SET
  name = 'iDatalink ADS-THR-AU1 — Audi and Bentley T-Harness',
  image_url = 'https://pisces.bbystatic.com/image2/BestBuy_US/images/products/6298/6298123_sd.jpg',
  description = $desc$Factory fit T-harness for select Audi and Bentley models 2017 and up. Includes a custom key box for immobilizer bypass, so no factory wires are cut. Specs: Audi and Bentley 2017 and up; key box included; plugs into factory connectors; works with select iDatastart, Firstech, Flashlogic, Omegalink and Orbit systems.$desc$
WHERE name LIKE 'iDatalink ADS-THR-AU1 — Plug-and-Play Vehicle Remote Start T-Harness%';

-- iDatalink ADS-THR-AU2 — Plug-and-Play Vehicle Remote Start T-Harness
UPDATE products SET
  name = 'iDatalink ADS-THR-AU2 — Audi and VW T-Harness',
  image_url = 'https://cdn.shopify.com/s/files/1/0265/6835/9996/products/iDatalink_ADS-THR-AU2.jpg?v=1776226865',
  description = $desc$Factory fit T-harness for select Audi and Volkswagen models 2008 to 2018. Includes a custom key box for vehicles that need a key for immobilizer bypass. Specs: Audi and VW 2008-2018; key box included; plug-in factory connectors; module sold separately.$desc$
WHERE name LIKE 'iDatalink ADS-THR-AU2 — Plug-and-Play Vehicle Remote Start T-Harness%';

-- iDatalink ADS-THR-BM1 — Plug-and-Play Vehicle Remote Start T-Harness
UPDATE products SET
  name = 'iDatalink ADS-THR-BM1 — BMW and Mini T-Harness',
  image_url = 'https://cdn.shopify.com/s/files/1/0265/6835/9996/files/iDatalink_ADS-THR-BM1.jpg?v=1702685383',
  description = $desc$T-harness for select BMW and Mini models 2005 to 2016. Includes the XP-BM1 expansion module. Specs: BMW and Mini 2005-2016; XP-BM1 included; only works with the CMBMXA0 controller; plugs into factory connectors.$desc$
WHERE name LIKE 'iDatalink ADS-THR-BM1 — Plug-and-Play Vehicle Remote Start T-Harness%';

-- iDatalink ADS-THR-CH4 — Plug-and-Play Vehicle Remote Start T-Harness
UPDATE products SET
  name = 'iDatalink ADS-THR-CH4 — Chrysler TipStart T-Harness',
  image_url = 'https://cdn.shopify.com/s/files/1/0724/5692/9601/files/idatalink-ads-thr-ch4-remote-start-t-harness-for-select-2008-chrysler-dodge-jeep-ram-and-vw-tipstart-8461075.jpg?v=1793549649',
  description = $desc$Factory fit T-harness for select Chrysler group TipStart models 2008 and up. Specs: Chrysler, Dodge, Jeep, Ram and VW 2008 and up; TipStart ignition; works with CMCHXA0, CMHCXA0, HC1151A, HC2342AC, HC3452A, HC3452AE and HCX000A modules.$desc$
WHERE name LIKE 'iDatalink ADS-THR-CH4 — Plug-and-Play Vehicle Remote Start T-Harness%';

-- iDatalink ADS-THR-CH5 — Plug-and-Play Vehicle Remote Start T-Harness
UPDATE products SET
  name = 'iDatalink ADS-THR-CH5 — Chrysler Standard Key T-Harness',
  image_url = 'https://cdn.shopify.com/s/files/1/0724/5692/9601/products/idatalink-ads-thr-ch5-factory-fit-t-harness-7410649.jpg?v=1793552046',
  description = $desc$Factory fit T-harness for select Chrysler group standard key models 2005 and up. Specs: Chrysler, Dodge and Jeep 2005 and up; standard key ignition; plug-in factory connectors; little analog wiring; module sold separately.$desc$
WHERE name LIKE 'iDatalink ADS-THR-CH5 — Plug-and-Play Vehicle Remote Start T-Harness%';

-- iDatalink ADS-THR-CH7 — Plug-and-Play Vehicle Remote Start T-Harness
UPDATE products SET
  name = 'iDatalink ADS-THR-CH7 — Chrysler TipStart T-Harness',
  image_url = 'https://cdn.shopify.com/s/files/1/0562/4171/7417/products/57_cd1ac18f-5bd4-4bd3-8447-07fe4947ae48.jpg?v=1622232242',
  description = $desc$Factory fit T-harness for select Chrysler group TipStart models 2011 and up. Fits the RS-CH7 and RS-CH8 firmware models. Specs: Chrysler, Dodge, Jeep and Ram 2011 and up; TipStart; plugs into factory connectors; module sold separately.$desc$
WHERE name LIKE 'iDatalink ADS-THR-CH7 — Plug-and-Play Vehicle Remote Start T-Harness%';

-- iDatalink ADS-THR-CH8 — Plug-and-Play Vehicle Remote Start T-Harness
UPDATE products SET
  name = 'iDatalink ADS-THR-CH8 — Chrysler TipStart Harness',
  image_url = '',
  description = $desc$No ADS-THR-CH8 harness is listed in the iDatalink catalog. The RS-CH8 firmware uses the ADS-THR-CH7 harness. Specs: Chrysler group TipStart models 2011 and up; use ADS-THR-CH7; confirm fitment before ordering.$desc$
WHERE name LIKE 'iDatalink ADS-THR-CH8 — Plug-and-Play Vehicle Remote Start T-Harness%';

-- iDatalink ADS-THR-CH12 — Plug-and-Play Vehicle Remote Start T-Harness
UPDATE products SET
  name = 'iDatalink ADS-THR-CH12 — Chrysler, Dodge and Jeep T-Harness',
  image_url = 'https://cdn.shopify.com/s/files/1/0724/5692/9601/files/idatalink-ads-thr-ch12-remote-start-t-harness-for-select-2011-chryslerdodgejeepram-7641512.jpg?v=1793549648',
  description = $desc$Factory fit T-harness for select Chrysler, Dodge and Jeep models 2011 and up. Specs: Chrysler, Dodge, Jeep and Ram 2011 and up; plugs into factory connectors; little analog wiring; works with select iDatastart, Firstech, Flashlogic, Omegalink and Orbit systems.$desc$
WHERE name LIKE 'iDatalink ADS-THR-CH12 — Plug-and-Play Vehicle Remote Start T-Harness%';

-- iDatalink ADS-THR-FO1 — Plug-and-Play Vehicle Remote Start T-Harness
UPDATE products SET
  name = 'iDatalink ADS-THR-FO1 — Ford Group T-Harness',
  image_url = 'https://cdn.shopify.com/s/files/1/0724/5692/9601/files/idatalink-ads-thr-fo1-remote-start-t-harness-for-select-2006-fordlincolnmercurymazda-7215466.jpg?v=1793549647',
  description = $desc$Factory fit T-harness for select Ford group vehicles 2006 and up, including standard 40-bit and 80-bit keys. Specs: Ford, Lincoln, Mercury and Mazda 2006 and up; 40-bit and 80-bit keys; plugs into factory connectors; module sold separately.$desc$
WHERE name LIKE 'iDatalink ADS-THR-FO1 — Plug-and-Play Vehicle Remote Start T-Harness%';

-- iDatalink ADS-THR-FO2 — Plug-and-Play Vehicle Remote Start T-Harness
UPDATE products SET
  name = 'iDatalink ADS-THR-FO2 — Ford Group Harness',
  image_url = '',
  description = $desc$No ADS-THR-FO2 harness is listed in the iDatalink catalog. The Ford group harness for 2006 and up is ADS-THR-FO1. Specs: Ford, Lincoln, Mercury and Mazda 2006 and up; use ADS-THR-FO1; confirm fitment before ordering.$desc$
WHERE name LIKE 'iDatalink ADS-THR-FO2 — Plug-and-Play Vehicle Remote Start T-Harness%';

-- Python 3105P
UPDATE products SET
  name = 'Python 3105P — 1-Way Security and Keyless Entry System',
  image_url = 'https://cdn.shopify.com/s/files/1/1639/5151/products/Python-3105P-3105P-1-Way-Security-Keyless-Entry-System-with-_25-Mile-Range-4-Button-Remotes.jpg?v=1743757984',
  description = $desc$Python 3105P 1-way security and keyless entry system. Security only, no remote start. Specs: up to 1/4 mile range; two 4-button 1-way remotes; Clone-Safe Code-Hopping; Failsafe starter kill; Stinger DoubleGuard shock sensor; Revenger 6-tone siren; 2 auxiliary outputs; Directed SmartStart compatible.$desc$
WHERE name LIKE 'Python 3105P%';

-- Python 3305P
UPDATE products SET
  name = 'Python 3305P — 2-Way LCD Security System',
  image_url = 'https://www.autostartx.com/uploads/5/9/9/2/59921123/edited/python-car-alarm-2-way.jpg',
  description = $desc$Python 3305P 2-way security and keyless entry system, also called Responder 460. Security only, no remote start. Specs: up to 1/4 mile range; one 2-way LCD remote plus one 4-button 1-way companion; Stinger DoubleGuard shock sensor; Revenger 6-tone siren; 2 auxiliary outputs; Failsafe starter kill; SmartStart compatible.$desc$
WHERE name LIKE 'Python 3305P%';

-- Python 4105P
UPDATE products SET
  name = 'Python 4105P — 1-Way Remote Start System',
  image_url = 'https://cdn.shopify.com/s/files/1/1639/5151/products/Python-4105P-4105P-1-Way-Remote-Start-System-with-_25-Mile-Range-2-Remotes.jpg?v=1743757974',
  description = $desc$Python 4105P 1-way remote start system. Specs: up to 1/4 mile range; two 4-button 1-way remotes; lock, unlock, trunk and remote start; one auxiliary channel; horn honk; Virtual Tach; Bitwriter programmable; separate ESP2 and D2D ports; onboard remote start relays; SmartStart compatible.$desc$
WHERE name LIKE 'Python 4105P%';

-- Python 4706P
UPDATE products SET
  name = 'Python 4706P — 2-Way LCD Remote Start System',
  image_url = '',
  description = $desc$Python 4706P 2-way LCD remote start system. Remote start only, no alarm. Specs: up to one mile range; one 2-way LCD remote with command confirmation plus one 1-way companion; run-time countdown and timer start; 4 auxiliary channels; car finder; separate ESP2 and D2D ports; SmartStart compatible.$desc$
WHERE name LIKE 'Python 4706P%';

-- Python 4806P
UPDATE products SET
  name = 'Python 4806P — 2-Way LED Remote Start System',
  image_url = 'https://cdn.shopify.com/s/files/1/1639/5151/products/Python-4806P-4806P-2-Way-LED-Remote-Start-System-with-1-Mile-Range.jpg?v=1743757940',
  description = $desc$Python 4806P 2-way LED remote start system with one mile range. Specs: 2-way LED remote with command confirmation plus one 1-way companion; 4 auxiliary channels; horn honk; rechargeable remote battery; manual transmission compatible; flex relay; separate ESP2 and D2D ports; onboard remote start relays; SmartStart compatible.$desc$
WHERE name LIKE 'Python 4806P%';

-- Python 5305P
UPDATE products SET
  name = 'Python 5305P — 2-Way LCD Security and Remote Start',
  image_url = 'https://cdn.shopify.com/s/files/1/1639/5151/products/Python-5305P-5305P-2-Way-LCD-Security-Remote-Start-System-with-_25-Mile-Range-2-Remotes.jpg?v=1743757971',
  description = $desc$Python 5305P 2-way LCD security and remote start system. Specs: up to 1/4 mile range; one 2-way LCD remote plus one 1-way 4-button companion; Stinger DoubleGuard shock sensor; Revenger 6-tone siren; 3 auxiliary channels; horn honk; separate ESP2 and D2D ports; onboard remote start relays; SmartStart compatible.$desc$
WHERE name LIKE 'Python 5305P%';

-- Python 5706P
UPDATE products SET
  name = 'Python 5706P — 2-Way LCD Security and Remote Start',
  image_url = 'https://cdn.shopify.com/s/files/1/1639/5151/products/Python-5706P-Responder-LC3-SST-2-Way-Security-Remote-Start-System-with-1-Mile-Range.jpg?v=1743757939',
  description = $desc$Python 5706P Responder LC3 2-way LCD security and remote start system. Specs: up to one mile range; rechargeable Li-ion LCD remote with priority icon map plus 1-way companion; Stinger DoubleGuard shock sensor; Revenger 6-tone siren; 4 auxiliary channels; manual transmission compatible; onboard remote start relays; SmartStart compatible.$desc$
WHERE name LIKE 'Python 5706P%';

-- Python 5906P
UPDATE products SET
  name = 'Python 5906P — Responder HD Color Security and Remote Start',
  image_url = 'https://autoandtruckhero.com/files/images/featured-items/5906_large.jpg',
  description = $desc$Python 5906P Responder HD Color 2-way security and remote start system. Specs: up to one mile range; color LCD remote with menu jog wheel and animations plus 5-button 1-way companion; SuperCode encryption; Stinger DoubleGuard shock sensor; Neo Revenger 6-tone siren; failsafe starter kill; 4 auxiliary channels; dome light supervision; VSM100 SmartStart ready.$desc$
WHERE name LIKE 'Python 5906P%';

-- Python 7756P
UPDATE products SET
  name = 'Python 7756P — 2-Way LCD Replacement Remote',
  image_url = 'https://access1alarm.com/images/com_eshop/products/resized/image_6705771b73f6d_7756P-ebay-800x800.jpg',
  description = $desc$Python 7756P replacement remote control, not a full system. Responder LC3 SST 2-way LCD transmitter with one mile range and SuperCode. Works with Python 4706P and 5706P systems and the DS3, DS3+, DS4 and DS4+ systems, and is the LCD upgrade for 4606P and 5606P. Includes programming instructions.$desc$
WHERE name LIKE 'Python 7756P%';

-- Python 7857P
UPDATE products SET
  name = 'Python 7857P — 2-Way LED Replacement Remote',
  image_url = 'https://access1alarm.com/images/com_eshop/products/resized/PYTHON%207857-800x800.jpg',
  description = $desc$Python 7857P replacement remote control, not a full system. 2-way LED transmitter with one mile range and a rechargeable battery. Works with Python 4606P, 4806P, 5606P and 5706P systems and the DS3, DS3+, DS4 and DS4+ systems. Replaces the 7856P remote. Includes programming instructions.$desc$
WHERE name LIKE 'Python 7857P%';

-- iDatalink ADS-THR-SU1 — Plug-and-Play Vehicle Remote Start T-Harness
UPDATE products SET
  name = 'iDatalink ADS-THR-SU1 — Subaru Standard-Key T-Harness',
  image_url = 'https://131610923.cdn6.editmysite.com/uploads/1/3/1/6/131610923/J7O2LGQUFLLWAZVGAK2VM22W.jpeg',
  description = $desc$iDataLink ADS-THR-SU1 factory-fit T-harness for select Subaru with standard key 2017 and up. Plugs into factory connectors with little or no analog wiring and includes ACC-RFID1. Specs: brand: iDatalink; type: plug-and-play T-harness; fits: select Subaru standard key 2017+; includes: ACC-RFID1; works with: iDatastart, Firstech, Flashlogic, Omegalink and Orbit systems.$desc$
WHERE name LIKE 'iDatalink ADS-THR-SU1 — Plug-and-Play Vehicle Remote Start T-Harness%';

-- iDatalink ADS-THR-SU2 — Plug-and-Play Vehicle Remote Start T-Harness
UPDATE products SET
  name = 'iDatalink ADS-THR-SU2 — Subaru Push-to-Start T-Harness',
  image_url = 'https://storage.sharptruck.com/images/51911976_compustar-t-harness-subaru-push-to-start.jpeg',
  description = $desc$iDataLink ADS-THR-SU2 factory-fit T-harness for select Subaru push-to-start models 2017 and up. Plugs into factory connectors with little or no analog wiring. Specs: brand: iDatalink; type: plug-and-play T-harness; fits: select Subaru push-to-start 2017+; works with: iDatastart, Firstech, Flashlogic, Omegalink and Orbit systems; no wire cutting.$desc$
WHERE name LIKE 'iDatalink ADS-THR-SU2 — Plug-and-Play Vehicle Remote Start T-Harness%';

-- iDatalink ADS-THR-TL1 — Plug-and-Play Vehicle Remote Start T-Harness
UPDATE products SET
  name = 'iDatalink ADS-THR-TL1 — Toyota/Lexus T-Harness',
  image_url = 'https://www.cartoys.com/cdn/shop/files/idatalink-ads-thr-tl5-remote-start-t-harness-for-select-2010-toyotascion-6182932.jpg?v=1793549648',
  description = $desc$iDataLink ADS-THR-TL1 factory-fit T-harness in the Toyota/Lexus TL family. Plugs into factory connectors with little or no analog wiring. Specs: brand: iDatalink; type: plug-and-play T-harness; family: Toyota/Scion key start; note: the Firstech catalog pairs the TL1 code with 2006-2013 Toyota/Scion; confirm fitment on the iDatalink coverage chart. Picture shows the TL5 harness of the same family.$desc$
WHERE name LIKE 'iDatalink ADS-THR-TL1 — Plug-and-Play Vehicle Remote Start T-Harness%';

-- iDatalink ADS-THR-TL2 — Plug-and-Play Vehicle Remote Start T-Harness
UPDATE products SET
  name = 'iDatalink ADS-THR-TL2 — Toyota/Lexus Push-to-Start T-Harness',
  image_url = 'https://www.cartoys.com/cdn/shop/files/idatastart-ads-thr-tl7-remote-start-t-harness-for-select-2010-toyotalexus-push-to-start-7662131.jpg?v=1793549647',
  description = $desc$iDataLink ADS-THR-TL2 factory-fit T-harness in the Toyota/Lexus push-to-start TL family. Plugs into factory connectors with little or no analog wiring. Specs: brand: iDatalink; type: plug-and-play T-harness; family: Toyota/Lexus push-to-start; note: the Firstech catalog pairs the TL2 code with 2009-2019 Toyota/Lexus; confirm fitment on the iDatalink coverage chart. Picture shows the TL7 harness of the same family.$desc$
WHERE name LIKE 'iDatalink ADS-THR-TL2 — Plug-and-Play Vehicle Remote Start T-Harness%';

-- iDatalink ADS-THR-TL5 — Plug-and-Play Vehicle Remote Start T-Harness
UPDATE products SET
  name = 'iDatalink ADS-THR-TL5 — Toyota/Scion Standard-Key T-Harness',
  image_url = 'https://www.cartoys.com/cdn/shop/files/idatalink-ads-thr-tl5-remote-start-t-harness-for-select-2010-toyotascion-6182932.jpg?v=1793549648',
  description = $desc$iDataLink ADS-THR-TL5 factory-fit T-harness for select Toyota/Scion standard key models from 2010 and up. Plugs into factory connectors with little or no analog wiring. Specs: brand: iDatalink; type: plug-and-play T-harness; fits: Toyota/Scion standard key 2010+; works with: iDatastart, Firstech, Flashlogic, Omegalink and Orbit systems.$desc$
WHERE name LIKE 'iDatalink ADS-THR-TL5 — Plug-and-Play Vehicle Remote Start T-Harness%';

-- iDatalink ADS-THR-TL7 — Plug-and-Play Vehicle Remote Start T-Harness
UPDATE products SET
  name = 'iDatalink ADS-THR-TL7 — Toyota/Lexus Push-to-Start T-Harness',
  image_url = 'https://www.cartoys.com/cdn/shop/files/idatastart-ads-thr-tl7-remote-start-t-harness-for-select-2010-toyotalexus-push-to-start-7662131.jpg?v=1793549647',
  description = $desc$iDataLink ADS-THR-TL7 factory-fit T-harness for select Toyota/Lexus push-to-start models 2010 and up. Plugs into factory connectors with little or no analog wiring. Specs: brand: iDatalink; type: plug-and-play T-harness; fits: Toyota/Lexus push-to-start 2010+; works with: iDatastart, Firstech, Flashlogic, Omegalink and Orbit systems; keeps factory wires intact.$desc$
WHERE name LIKE 'iDatalink ADS-THR-TL7 — Plug-and-Play Vehicle Remote Start T-Harness%';

-- iDatalink ADS-THR-TL9 — Plug-and-Play Vehicle Remote Start T-Harness
UPDATE products SET
  name = 'iDatalink ADS-THR-TL9 — Toyota/Lexus Standard-Key T-Harness',
  image_url = 'https://www.cartoys.com/cdn/shop/files/idatalink-ads-thr-tl5-remote-start-t-harness-for-select-2010-toyotascion-6182932.jpg?v=1793549648',
  description = $desc$iDataLink ADS-THR-TL9 factory-fit T-harness in the Toyota/Lexus standard key TL family. Plugs into factory connectors with little or no analog wiring. Specs: brand: iDatalink; type: plug-and-play T-harness; family: Toyota/Lexus standard key; note: the Firstech catalog pairs the TL9 code with 2010-2020 Toyota/Lexus; confirm fitment on the iDatalink coverage chart. Picture shows the TL5 harness of the same family.$desc$
WHERE name LIKE 'iDatalink ADS-THR-TL9 — Plug-and-Play Vehicle Remote Start T-Harness%';

-- iDatalink ADS-THR-VW1 — Plug-and-Play Vehicle Remote Start T-Harness
UPDATE products SET
  name = 'iDatalink ADS-THR-VW1 — VW/Audi T-Harness 2006-Up',
  image_url = 'https://www.cartoys.com/cdn/shop/files/idatastart-ads-thr-vw1-remote-start-t-harness-for-select-2006-volkswagenaudi-1607248.jpg?v=1793547368',
  description = $desc$iDataLink ADS-THR-VW1 factory-fit T-harness for select Volkswagen/Audi models from 2006 and up. Plugs into factory connectors with little or no analog wiring. Specs: brand: iDatalink; type: plug-and-play T-harness; fits: select VW/Audi 2006+; works with: iDatastart, Firstech, Flashlogic, Omegalink and Orbit systems; no soldering.$desc$
WHERE name LIKE 'iDatalink ADS-THR-VW1 — Plug-and-Play Vehicle Remote Start T-Harness%';

-- iDatalink ADS-THR-VW2 — Plug-and-Play Vehicle Remote Start T-Harness
UPDATE products SET
  name = 'iDatalink ADS-THR-VW2 — VW/Audi T-Harness with Keybox',
  image_url = 'https://cdn11.bigcommerce.com/s-oqfwjl/images/stencil/1280x1280/products/96075/655310/ads-thr-vw2__1__75939.1796762880.jpg?c=2',
  description = $desc$iDataLink ADS-THR-VW2 factory-fit T-harness for select Volkswagen and Audi 2016 and up. Includes a custom keybox for vehicles that need a key for immobilizer bypass. Specs: brand: iDatalink; type: plug-and-play T-harness; fits: select VW/Audi 2016+; includes: keybox; works with: iDatastart, Firstech, Flashlogic, Omegalink and Orbit systems.$desc$
WHERE name LIKE 'iDatalink ADS-THR-VW2 — Plug-and-Play Vehicle Remote Start T-Harness%';

-- Viper 3105V — Viper Security & Remote Start System
UPDATE products SET
  name = 'Viper 3105V — 1-Way Security and Keyless Entry System',
  image_url = 'https://www.viper.com/dA/59b726ccf2/1200maxw/1200cw/630ch/',
  description = $desc$Viper 3105V enhanced 1-way security and keyless entry system. Two 4-button remotes, Stinger DoubleGuard shock sensor and Revenger six-tone siren. Specs: 1-way; up to 1/4 mile; two 4-button remotes; shock sensor; Failsafe starter kill; 2 aux channels; SmartStart ready; remote start optional.$desc$
WHERE name LIKE 'Viper 3105V — Viper Security & Remote Start System%';

-- Viper 3305V — Viper Security & Remote Start System
UPDATE products SET
  name = 'Viper 3305V — 2-Way LCD Security System',
  image_url = 'https://www.viper.com/dA/2bd142468b/1200maxw/1200cw/630ch/',
  description = $desc$Viper 3305V LCD 2-way security system with keyless entry. One 2-way LCD remote and one 5-button 1-way companion. Specs: 2-way LCD; up to 1/4 mile; shock sensor; six-tone siren; starter kill; 4 aux channels; SmartStart ready; remote start optional.$desc$
WHERE name LIKE 'Viper 3305V — Viper Security & Remote Start System%';

-- Viper 350PLUS — Viper Security & Remote Start System
UPDATE products SET
  name = 'Viper 350 PLUS — 1-Way Security and Keyless Entry Kit',
  image_url = 'https://www.viper.com/dA/59b726ccf2/1200maxw/1200cw/630ch/',
  description = $desc$Viper 350 PLUS 1-way security and keyless entry kit, sold under the 3105V model number. Specs: 1-way; up to 1/4 mile; two 4-button remotes; shock sensor; starter kill; 120 dB siren; two aux channels; SmartStart compatible.$desc$
WHERE name LIKE 'Viper 350PLUS — Viper Security & Remote Start System%';

-- Viper 4105V — Viper Security & Remote Start System
UPDATE products SET
  name = 'Viper 4105V — 1-Way Remote Start and Keyless Entry',
  image_url = 'https://www.viper.com/dA/d2e4d6e3fb/1200maxw/1200cw/630ch/',
  description = $desc$Viper 4105V 1-way remote start and keyless entry system. Two 4-button remotes and onboard remote start relays. Specs: 1-way; up to 1/4 mile; two remotes; no alarm; 4 aux channels; ESP2 and D2D ports; SmartStart compatible.$desc$
WHERE name LIKE 'Viper 4105V — Viper Security & Remote Start System%';

-- Viper 4706V — Viper Security & Remote Start System
UPDATE products SET
  name = 'Viper 4706V — 2-Way LCD Remote Start System',
  image_url = 'https://web.archive.org/web/2022id_/https://www.viper.com/images/products/detail/4706v-1.png',
  description = $desc$Viper 4706V 2-way LCD remote start and keyless entry system with the Responder LC3 remote. Specs: 2-way LCD; up to 1 mile; rechargeable lithium-ion remote; one 1-way companion; 4 aux channels; onboard remote start relays; manual transmission capable.$desc$
WHERE name LIKE 'Viper 4706V — Viper Security & Remote Start System%';

-- Viper 4806V — Viper Security & Remote Start System
UPDATE products SET
  name = 'Viper 4806V — 2-Way LED Remote Start System',
  image_url = 'https://www.viper.com/dA/b87059d398/1200maxw/1200cw/630ch/',
  description = $desc$Viper 4806V 2-way LED remote start and keyless entry system with GhostLight LED confirmation. Specs: 2-way LED; up to 1 mile; one 1-way 5-button companion; 4 aux channels; onboard remote start relays; manual transmission capable.$desc$
WHERE name LIKE 'Viper 4806V — Viper Security & Remote Start System%';

-- Viper 5105V — Viper Security & Remote Start System
UPDATE products SET
  name = 'Viper 5105V — 1-Way Security and Remote Start System',
  image_url = 'https://www.viper.com/dA/a8c571f3cd/1200maxw/1200cw/630ch/',
  description = $desc$Viper 5105V enhanced 1-way security and remote start system. Two 4-button remotes, shock sensor and six-tone siren. Specs: 1-way; up to 1/4 mile; onboard remote start relays; starter kill; 4 aux channels; ESP2 and D2D ports; SmartStart compatible.$desc$
WHERE name LIKE 'Viper 5105V — Viper Security & Remote Start System%';

-- Viper 5305V — Viper Security & Remote Start System
UPDATE products SET
  name = 'Viper 5305V — 2-Way LCD Security and Remote Start',
  image_url = 'https://www.viper.com/dA/cee6e61779/1200maxw/1200cw/630ch/',
  description = $desc$Viper 5305V 2-way LCD security and remote start system with a backlit 4-button LCD remote. Specs: 2-way LCD; up to 1/4 mile; one 1-way companion; shock sensor; six-tone siren; starter kill; onboard remote start relays; SmartStart compatible.$desc$
WHERE name LIKE 'Viper 5305V — Viper Security & Remote Start System%';

-- Viper 5706V — Viper Security & Remote Start System
UPDATE products SET
  name = 'Viper 5706V — 2-Way LC3 Security and Remote Start',
  image_url = 'https://www.viper.com/dA/9a81750043/1200maxw/1200cw/630ch/',
  description = $desc$Viper 5706V 2-way Responder LC3 security and remote start system with a rechargeable LCD remote. Specs: 2-way LCD; up to 1 mile; one 1-way companion; shock sensor; six-tone siren; starter kill; 4 aux channels; 5 buttons.$desc$
WHERE name LIKE 'Viper 5706V — Viper Security & Remote Start System%';

-- Viper 5808V — Viper Security & Remote Start System
UPDATE products SET
  name = 'Viper 5808V — 2-Way LED Security and Remote Start',
  image_url = 'https://www.viper.com/dA/ee3f8dcc5d/1200maxw/1200cw/630ch/',
  description = $desc$Viper 5808V 2-way LED security and remote start system. One LED command-confirming remote and one 1-way 5-button remote. Specs: 2-way LED; up to 1 mile; starter interrupt; impact sensor; six-tone siren; keyless entry; SmartStart Pro compatible.$desc$
WHERE name LIKE 'Viper 5808V — Viper Security & Remote Start System%';

-- Viper 5906V — Viper Security & Remote Start System
UPDATE products SET
  name = 'Viper 5906V — 2-Way Color LCD Security and Remote Start',
  image_url = 'https://www.viper.com/dA/4d5c056aeb/1200maxw/1200cw/630ch/',
  description = $desc$Viper 5906V 2-way color OLED security and remote start system with the Responder HD remote. Specs: 2-way color LCD; up to 1 mile (5280 ft); one companion remote; mini-USB charging; menu wheel; shock sensor; starter kill; 4 aux channels.$desc$
WHERE name LIKE 'Viper 5906V — Viper Security & Remote Start System%';

-- Viper DS4VB — Viper Security & Remote Start System
UPDATE products SET
  name = 'Viper DS4VB — DS4V Digital Remote Start with Bluetooth',
  image_url = 'https://www.viper.com/dA/1133940f10/1200maxw/1200cw/630ch/',
  description = $desc$Viper DS4VB digital remote start system with Bluetooth, built on the DS4V module. Smartphone control and wireless programming, plus OEM 3X lock start. Specs: integrated data bus interface; keyless entry; temperature sensor; valet and LED switch; harnesses included; upgrades to long-range remotes and SmartStart.$desc$
WHERE name LIKE 'Viper DS4VB — Viper Security & Remote Start System%';

-- Viper DS4VP — Viper Security & Remote Start System
UPDATE products SET
  name = 'Viper DS4VP — DS4V+ Digital Remote Start with High-Current Relays',
  image_url = 'https://www.viper.com/dA/45efac614f/1200maxw/1200cw/630ch/',
  description = $desc$Viper DS4VP digital remote start system with Bluetooth and high-current relays, built on the DS4V+ module. Specs: integrated data bus interface; high-current relays; OEM 3X lock start; keyless entry; temperature sensor; valet and LED switch; harnesses included; manual and automatic transmissions.$desc$
WHERE name LIKE 'Viper DS4VP — Viper Security & Remote Start System%';

COMMIT;
