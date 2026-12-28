# Project status

- Ray retains the latest aircraft snapshot for up to ten minutes after a timeout and labels historical positions in the merged HUD.
- The fallback and its Edge regression preserve source time, altitude and access to Global Updates. Historical positions stay off the live map.
- Verified with 133 Ray and 445 RUTHLESS unit tests. This branch is based on ad2d4cf.
- Next verify live aircraft details when the public provider responds and keep the aircraft check separate from the integration tests.
