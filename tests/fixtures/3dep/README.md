# Real 3DEP crop

`real-crop.tif` is a 32 × 32 pixel elevation crop of a real hillside (about
10 m of relief across 38 m), exported by the USGS 3D Elevation Program
ImageServer. It checks the raster reader against what the real producer
writes. It is real map data in a fixture, an exception waiting for the
owner's decision (docs/WORLD.md, No real places in harness code, tests or
fixtures); neither its place nor its coordinates are written here. The file's
own GeoTIFF tags say where it lies, and `tests/terrain.test.mjs` reads them
with a few lines of its own.

- Downloaded 2026-11-08 01:04 UTC.
- Request: the ImageServer's `exportImage` with `bboxSR=4326`,
  `imageSR=4326`, `size=32,32`, `format=tiff`, `pixelType=F32`,
  `noDataInterpretation=esriNoDataMatchAny`,
  `interpolation=RSP_BilinearInterpolation`, `compression=None`, `f=image`
  (the bbox left out here).
- Parameters checked against the ArcGIS REST "Export Image" reference
  (https://developers.arcgis.com/rest/services-reference/enterprise/export-image/).
- What came back (66 342 bytes): classic little-endian TIFF, float32, no
  compression, one 128 × 128 tile (the server's tile size, padded past the
  32 × 32 image), EPSG:4326, PixelIsArea, pixel size 1.1875e-5° (the server
  squared the pixels), no GDAL_NODATA tag.
- Licence: USGS 3DEP data is in the public domain.
