# Bridge Distress Detection Guide

Complete guide to detect structural distress in bridges using point cloud analysis.

## Quick Start

### 1. Backend API (FastAPI)

Start the FastAPI server:

```bash
cd fastapi
uvicorn app.main:app --reload --host 0.0.0.0 --port 8080
```

**Public Endpoints (no auth required):**

- `GET /distress/bridges` - List available bridge LAS files in S3
- `POST /distress/analyze` - Analyze a single bridge

### 2. Frontend Dashboard (React)

Access the dashboard at `http://localhost:3000` → Distress Analysis page

**Features:**
- Select bridge from S3
- Real-time analysis (connects to backend API)
- View distress percentage, roughness stats, severity level
- Error handling and loading states

### 3. Batch Analysis (Python Script)

Process multiple bridges at once:

```bash
# Basic: analyze all bridges in RKGL
python batch_distress_analyzer.py

# Limit to first 5 bridges
python batch_distress_analyzer.py --limit 5

# Custom S3 prefix
python batch_distress_analyzer.py --prefix upload/model_3d/OTHER_REGION/

# Save to custom output file
python batch_distress_analyzer.py --output results/today_bridges.json

# Adjust analysis parameters
python batch_distress_analyzer.py --sample-rate 50 --percentile 80
```

**Output:** `batch_distress_report_YYYYMMDD_HHMMSS.json`

Contains:
- Summary statistics (avg/max/min distress %)
- Severity distribution (critical/high/medium/low)
- Per-bridge analysis (distress %, roughness stats, points count)
- Error log

## API Reference

### GET /distress/bridges

List bridge LAS files in S3.

```bash
curl http://localhost:8080/distress/bridges
```

**Response:**
```json
{
  "bridges": [
    {
      "name": "MNB 1363+942.las",
      "s3_key": "upload/model_3d/RKGL/MNB 1363+942.las",
      "size_mb": 2048.5
    }
  ]
}
```

### POST /distress/analyze

Analyze a single bridge.

```bash
curl -X POST http://localhost:8080/distress/analyze \
  -H "Content-Type: application/json" \
  -d '{
    "s3_key": "upload/model_3d/RKGL/MNB 1363+942.las",
    "sample_rate": 100,
    "roughness_percentile": 85
  }'
```

**Parameters:**
- `s3_key` (string, required): S3 path to LAS file
- `sample_rate` (int, default 100): Analyze every Nth point
- `roughness_percentile` (int, default 85): Threshold for distress detection

**Response:**
```json
{
  "bridge_name": "MNB 1363+942",
  "total_points": 50000000,
  "sampled_points": 500000,
  "distress_points": 125000,
  "distress_percent": 25.0,
  "roughness_min": 0.001,
  "roughness_max": 0.5,
  "roughness_mean": 0.08,
  "roughness_threshold": 0.15
}
```

## Algorithm

**Distress Detection via Roughness Analysis:**

1. **Load & Sample**: Read LAS file, sample every N points
2. **Roughness Computation**: For each point, compute Z-variance of k nearest neighbors (k=15)
3. **Interpolation**: Interpolate roughness values across all points
4. **Thresholding**: Find 85th percentile of roughness distribution
5. **Distress Mask**: Points above threshold = distressed
6. **Scaling**: Scale sampled distress count to total point count

**Distress Severity:**
- CRITICAL: >30% distressed points
- HIGH: >15% distressed points
- MEDIUM: >5% distressed points
- LOW: ≤5% distressed points

## Configuration

### Environment Variables (.env)

```env
AWS_ACCESS_KEY_ID=your_key
AWS_SECRET_ACCESS_KEY=your_secret
AWS_S3_BUCKET_NAME=nhitbucket
AWS_S3_REGION_NAME=ap-south-1
```

### Analysis Parameters

Adjust in API calls or batch script:

| Parameter | Default | Notes |
|-----------|---------|-------|
| `sample_rate` | 100 | Smaller = more accurate, slower. Larger = faster, less accurate |
| `roughness_percentile` | 85 | Higher = more conservative (fewer distressed areas) |
| `k_neighbors` | 15 | Points to use for roughness (smaller = faster) |

## Examples

### Example 1: Single Bridge Analysis via API

```python
import requests

response = requests.post(
    'http://localhost:8080/distress/analyze',
    json={
        's3_key': 'upload/model_3d/RKGL/MNB 1363+942.las',
        'sample_rate': 100,
        'roughness_percentile': 85
    }
)

result = response.json()
print(f"Distress: {result['distress_percent']:.2f}%")
print(f"Roughness Mean: {result['roughness_mean']:.4f}")
```

### Example 2: Batch Analysis with Custom Output

```bash
python batch_distress_analyzer.py \
  --limit 10 \
  --sample-rate 50 \
  --percentile 80 \
  --output results/batch_analysis.json
```

### Example 3: Integration with Dashboard

The React dashboard automatically:
1. Fetches list of bridges via `GET /distress/bridges`
2. User selects bridge
3. Triggers `POST /distress/analyze` on click
4. Displays results with charts and severity indicators

## Troubleshooting

### API Returns 401 Unauthorized

The distress endpoints are on the **public router** (no auth required).
- Ensure `/distress/*` routes are NOT behind `/v1` prefix in `main.py`
- Check that `distress_public.router` is included before protected routers

### Analysis Times Out

For large files (>2GB):
- Increase `--sample-rate` (100→200)
- Decrease number of bridges `--limit 5`
- Use direct Python script instead of API

### Memory Issues

- Increase `--sample-rate` to 200 or 500
- Process fewer bridges at once with `--limit`
- Use smaller `k_neighbors` parameter

### S3 Access Denied

- Verify `.env` has correct AWS credentials
- Check S3 bucket exists and credentials have `s3:GetObject` permission
- Test with: `aws s3 ls s3://nhitbucket/upload/model_3d/RKGL/`

## Master Prompt (For Any AI)

Use this prompt with Claude, ChatGPT, Gemini, etc. to generate distress analysis:

```markdown
# Bridge Point Cloud Distress Analysis

You are analyzing a bridge point cloud (LAS file) for structural distress.

## Data
- Format: LAS (point cloud)
- Points: X, Y, Z coordinates + intensity
- Units: Meters

## Task
Detect distressed (rough, deteriorated) areas by analyzing point cloud geometry.

## Method
1. Load LAS file: Extract X, Y, Z arrays
2. Sample: Every Nth point (reduce memory)
3. Roughness: For each point, compute Z-variance of k nearest neighbors
4. Threshold: Find 85th percentile of roughness
5. Distress: Count points above threshold
6. Report: Return distress % and statistics

## Output (JSON)
{
  "bridge_name": "Name",
  "distress_percent": 25.0,
  "distress_severity": "HIGH",
  "roughness_mean": 0.08,
  "roughness_threshold": 0.15,
  "total_points": 50000000,
  "distress_points": 12500000
}

## Severity
- CRITICAL: >30%
- HIGH: >15%
- MEDIUM: >5%
- LOW: ≤5%
```

## Performance Benchmarks

| File Size | Sample Rate | Time (approx) | Memory |
|-----------|-------------|---------------|--------|
| 500 MB | 100 | 30s | 500 MB |
| 1 GB | 100 | 60s | 1 GB |
| 2 GB | 100 | 120s | 2 GB |
| 2 GB | 200 | 60s | 1 GB |

## Files Reference

```
Backend/Nhit_backend_aws/
├── fastapi/app/
│   ├── main.py                    # FastAPI app (includes distress_public router)
│   ├── routers/
│   │   ├── distress_public.py     # Public distress endpoints
│   │   └── distress.py            # Protected distress endpoints
├── batch_distress_analyzer.py     # Batch processor
├── distress_analyzer.py           # Standalone single-bridge analyzer
└── .env                           # AWS credentials

Frontend/nhit-frontend/src/
├── components/
│   └── DistressReport.jsx         # Dashboard component
└── pages/
    └── DistressAnalysisPage.jsx   # Full page wrapper
```

---

**Last Updated:** 2024
**Algorithm Version:** 1.0 (Roughness-based)
**Author:** Bridge Management System
