import unittest
from unittest.mock import patch
from xml.etree import ElementTree
from fastapi.testclient import TestClient
from app import app
import public_pages

class PublicPages(unittest.TestCase):
    def setUp(self):
        self.client=TestClient(app,base_url="http://localhost")
    def test_local_noindex(self):
        with patch.object(public_pages,"PUBLIC_BASE",""):
            self.assertIn('content="noindex,follow"',self.client.get("/").text)
            self.assertIn("Disallow: /",self.client.get("/robots.txt").text)
            self.assertEqual(self.client.get("/sitemap.xml").status_code,404)
    def test_public_canonical_discovery(self):
        with patch.object(public_pages,"PUBLIC_BASE","https://photo.example.com"):
            for path in ["/",*public_pages.GUIDES]:
                response=self.client.get(path)
                self.assertEqual(response.status_code,200)
                self.assertIn('rel="canonical" href="https://photo.example.com'+path+'"',response.text)
                self.assertNotIn('name="robots" content="noindex',response.text)
            sitemap=ElementTree.fromstring(self.client.get("/sitemap.xml").text)
            urls=[child[0].text for child in sitemap]
            self.assertEqual(set(urls),{"https://photo.example.com"+path for path in ["/",*public_pages.GUIDES]})
            self.assertIn("Sitemap: https://photo.example.com/sitemap.xml",self.client.get("/robots.txt").text)
    def test_api_not_indexable(self):
        self.assertEqual(self.client.get("/api/health").headers["X-Robots-Tag"],"noindex")
        self.assertEqual(self.client.get("/static/index.html").headers["X-Robots-Tag"],"noindex")
    def test_base_rejects_untrusted_input(self):
        with patch.dict("os.environ",{"PASSPORT_PUBLIC_URL":"https://example.com/some/path"}):
            with self.assertRaises(RuntimeError):
                public_pages.configured_base()
