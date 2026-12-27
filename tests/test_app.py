import base64
import io
import unittest
from unittest.mock import patch
from fastapi.testclient import TestClient
from PIL import Image
from app import app, dimensions, white_background, gate


def photo_bytes():
    image = Image.new('RGB', (700, 900), (0, 120, 180))
    image.paste((120, 60, 30), (200, 200, 500, 800))
    buf = io.BytesIO()
    image.save(buf, format='PNG')
    return buf.getvalue()


def fake_segment(image):
    # Deterministic mask verifies composition without a network/model dependency.
    alpha = Image.new('L', image.size, 0)
    alpha.paste(255, (200, 200, 500, 800))
    image = image.copy()
    image.putalpha(alpha)
    return image


class TestPhoto(unittest.TestCase):
    def setUp(self):
        with gate.lock:
            gate.hits.clear()
            gate.busy = False
            gate.rest_until = 0
        self.client = TestClient(app, base_url="http://localhost", headers={"X-Photo-Request": "1"})
        self.form = dict(x=0, y=0, crop_width=700, crop_height=900,
                         width_mm=35, height_mm=45, dpi=300)

    def send(self, form=None, raw=None):
        return self.client.post('/api/process', data=self.form if form is None else form,
                                files={'photo': ('photo.png', photo_bytes() if raw is None else raw, 'image/png')})

    def test_dimensions(self):
        self.assertEqual(dimensions(35, 45, 300), (413, 531))
        self.assertEqual(dimensions(50.8, 50.8, 300), (600, 600))

    def test_alpha_composite(self):
        im = Image.new('RGBA', (3, 1))
        im.putdata([(0, 0, 0, 0), (1, 2, 3, 255), (0, 0, 0, 128)])
        self.assertEqual(list(white_background(im).getdata()), [(255,255,255),(1,2,3),(127,127,127)])

    @patch('app.segment', side_effect=fake_segment)
    def test_api_export(self, segment):
        response = self.send()
        self.assertEqual(response.status_code, 200, response.text)
        body = response.json()
        self.assertEqual((body['width'],body['height'],body['dpi']), (413,531,300))
        for key, fmt in [('png','PNG'),('jpg','JPEG')]:
            image = Image.open(io.BytesIO(base64.b64decode(body[key])))
            self.assertEqual(image.format,fmt)
            self.assertEqual(image.size,(413,531))
            self.assertAlmostEqual(image.info['dpi'][0],300,delta=.1)
            self.assertEqual(image.getpixel((0,0)),(255,255,255))
        segment.assert_called_once()

    @patch('app.segment', side_effect=fake_segment)
    def test_custom_crop(self, segment):
        form = dict(self.form,x=100,y=100,crop_width=500,crop_height=500,width_mm=50.8,height_mm=50.8)
        self.assertEqual(self.send(form).json()['width'],600)

    @patch('app.segment', side_effect=fake_segment)
    def test_mask_export(self, segment):
        response = self.send(dict(self.form,mode="mask"))
        self.assertEqual(response.status_code,200,response.text)
        body=response.json()
        self.assertNotIn("jpg",body)
        with Image.open(io.BytesIO(base64.b64decode(body["mask"]))) as mask:
            self.assertEqual(mask.mode,"L")
            self.assertEqual(mask.size,(700,900))
            self.assertEqual(mask.getpixel((0,0)),0)
            self.assertEqual(mask.getpixel((300,300)),255)
        segment.assert_called_once()

    def test_mask_rejects_large_input(self):
        buf=io.BytesIO()
        Image.new("RGB",(1601,10)).save(buf,format="PNG")
        self.assertEqual(self.send(dict(self.form,mode="mask"),raw=buf.getvalue()).status_code,422)

    def test_reject_bad_crop(self):
        self.assertEqual(self.send(dict(self.form,x=-20)).status_code,422)
        self.assertEqual(self.send(dict(self.form,crop_width=200)).status_code,422)
        self.assertEqual(self.send(dict(self.form,dpi=900)).status_code,422)

    def test_reject_bad_photo(self):
        self.assertEqual(self.send(raw=b'not an image').status_code,400)

    def test_home(self):
        self.assertEqual(self.client.get('/').status_code,200)
        self.assertEqual(self.client.get('/api/health').json()['status'],'ok')

if __name__ == '__main__':
    unittest.main()
