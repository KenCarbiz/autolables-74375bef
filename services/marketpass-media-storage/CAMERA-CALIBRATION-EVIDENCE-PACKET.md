# Camera calibration evidence packet (2026-12-15-r1)

For owner review. Nothing here is registered; a camera can be registered only when every required value is verified by an independent reviewer.

Measurement records: 0. Errors: 0.


## mp-locked-straight (marketpass, straight wheels)

Registration: withheld

| Value | Native profile | State | Verified | Latest estimate |
|---|---|---|---|---|
| camera_height_m | - | unmeasured | - | - |
| camera_yaw_deg | - | unmeasured | - | - |
| camera_pitch_deg | - | unmeasured | - | - |
| focal_length_mm | - | unmeasured | - | - |
| vehicle_yaw_deg | - | unmeasured | - | - |
| steering_deg | - | unmeasured | - | - |
| vehicle_anchor_x | - | unmeasured | - | - |
| vehicle_ground_y | - | unmeasured | - | - |
| vehicle_length_fraction | - | unmeasured | - | - |
| ground_plane | - | unmeasured | - | - |
| horizon_y | - | unmeasured | - | - |
| shadow | - | unmeasured | - | - |
| reflection | - | unmeasured | - | - |
| safe_area | mp-ref02-desktop | unmeasured | - | - |
| safe_area | mp-ref02-desktop-hidpi | unmeasured | - | - |
| safe_area | mp-ref02-tablet | unmeasured | - | - |
| safe_area | mp-ref02-mobile | unmeasured | - | - |
| safe_area | mp-ref02-ultrawide | unmeasured | - | - |

## ri-signature-straight (inventory, straight wheels)

Registration: withheld

| Value | Native profile | State | Verified | Latest estimate |
|---|---|---|---|---|
| camera_height_m | - | unmeasured | - | - |
| camera_yaw_deg | - | unmeasured | - | - |
| camera_pitch_deg | - | unmeasured | - | - |
| focal_length_mm | - | unmeasured | - | - |
| vehicle_yaw_deg | - | unmeasured | - | - |
| steering_deg | - | unmeasured | - | - |
| vehicle_anchor_x | - | unmeasured | - | - |
| vehicle_ground_y | - | unmeasured | - | - |
| vehicle_length_fraction | - | unmeasured | - | - |
| ground_plane | - | unmeasured | - | - |
| horizon_y | - | unmeasured | - | - |
| shadow | - | unmeasured | - | - |
| reflection | - | unmeasured | - | - |
| safe_area | inventory-oem-classic-3x2 | unmeasured | - | - |
| safe_area | inventory-oem-classic-4x3 | unmeasured | - | - |
| safe_area | inventory-oem-signature-3x2 | unmeasured | - | - |
| safe_area | inventory-oem-signature-4x3 | unmeasured | - | - |

## ri-sport-turned (inventory, turned wheels)

Registration: withheld

| Value | Native profile | State | Verified | Latest estimate |
|---|---|---|---|---|
| camera_height_m | - | unmeasured | - | - |
| camera_yaw_deg | - | unmeasured | - | - |
| camera_pitch_deg | - | unmeasured | - | - |
| focal_length_mm | - | unmeasured | - | - |
| vehicle_yaw_deg | - | unmeasured | - | - |
| steering_deg | - | unmeasured | - | - |
| vehicle_anchor_x | - | unmeasured | - | - |
| vehicle_ground_y | - | unmeasured | - | - |
| vehicle_length_fraction | - | unmeasured | - | - |
| ground_plane | - | unmeasured | - | - |
| horizon_y | - | unmeasured | - | - |
| shadow | - | unmeasured | - | - |
| reflection | - | unmeasured | - | - |
| safe_area | inventory-oem-classic-3x2 | unmeasured | - | - |
| safe_area | inventory-oem-classic-4x3 | unmeasured | - | - |
| safe_area | inventory-oem-signature-3x2 | unmeasured | - | - |
| safe_area | inventory-oem-signature-4x3 | unmeasured | - | - |

## cr-premium-hero (customer-room, straight wheels) - HELD: customer-room-design-pending

Registration: withheld

| Value | Native profile | State | Verified | Latest estimate |
|---|---|---|---|---|
| camera_height_m | - | unmeasured | - | - |
| camera_yaw_deg | - | unmeasured | - | - |
| camera_pitch_deg | - | unmeasured | - | - |
| focal_length_mm | - | unmeasured | - | - |
| vehicle_yaw_deg | - | unmeasured | - | - |
| steering_deg | - | unmeasured | - | - |
| vehicle_anchor_x | - | unmeasured | - | - |
| vehicle_ground_y | - | unmeasured | - | - |
| vehicle_length_fraction | - | unmeasured | - | - |
| ground_plane | - | unmeasured | - | - |
| horizon_y | - | unmeasured | - | - |
| shadow | - | unmeasured | - | - |
| reflection | - | unmeasured | - | - |
| safe_area | cr-desktop-wide | unmeasured | - | - |
| safe_area | cr-desktop | unmeasured | - | - |
| safe_area | cr-tablet | unmeasured | - | - |
| safe_area | cr-mobile | unmeasured | - | - |

## How each value is measured

- camera_height_m (m): Lens centre above the ground plane at the vehicle position, read from the reference capture rig or solved from a measured scene.
- camera_yaw_deg (deg): Camera heading relative to the vehicle's longitudinal axis, positive to the vehicle's left.
- camera_pitch_deg (deg): Optical axis tilt from horizontal, positive upward.
- focal_length_mm (mm (35 mm equivalent)): 35 mm-equivalent focal length of the reference capture.
- vehicle_yaw_deg (deg): Vehicle heading relative to the image plane; 0 is a straight side profile.
- steering_deg (deg): Front road-wheel angle; exactly 0 for straight-wheel cameras.
- vehicle_anchor_x (fraction of canvas width): Horizontal position of the vehicle's ground-contact centre.
- vehicle_ground_y (fraction of canvas height): Vertical position of the tyre contact line.
- vehicle_length_fraction (fraction of canvas width): Bumper-to-bumper projected length.
- ground_plane (homography (3x3, row-major)): Image-to-ground homography solved from at least four measured floor points.
- horizon_y (fraction of canvas height): Vanishing line of the ground plane.
- shadow (azimuth deg, elevation deg, softness px): Key light direction and contact shadow softness from the background master's lighting reference.
- reflection (floor reflectance 0..1, falloff px): Ground reflection strength and falloff; 0 for matte surfaces.
- safe_area per native profile: vehicle_box, text_overlay_box, logo_exclusion_box and crop_guard_box as [x, y, w, h] canvas fractions, measured on the native canvas, never scaled from another profile.
