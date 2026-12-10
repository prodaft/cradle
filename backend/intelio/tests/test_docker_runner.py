import json
import socket
from unittest.mock import MagicMock, patch

from ..models.base import EnrichmentRequest
from ..runner.docker_runner import run_enricher_container
from .utils import IntelioTestCase


class DockerRunnerTest(IntelioTestCase):
    def setUp(self):
        super().setUp()
        self.request = EnrichmentRequest.objects.create(
            title="r", user=self.admin, artifact={"entry_class": "ip", "name": "1.1.1.1"}
        )
        self.docker = MagicMock()
        self.container = self.docker.containers.create.return_value
        self.container.wait.return_value = {"StatusCode": 0}
        self.container.logs.return_value = json.dumps({"warnings": ["looked up"]}).encode()

    def test_the_job_goes_to_stdin_and_nothing_is_mounted(self):
        with patch("docker.from_env", return_value=self.docker):
            result = run_enricher_container("VirusTotalEnricher", {}, self.request.entries(), self.request)

        create_kwargs = self.docker.containers.create.call_args.kwargs
        self.assertTrue(create_kwargs["stdin_open"])
        self.assertNotIn("volumes", create_kwargs)
        attached = self.container.attach_socket.return_value
        job = json.loads(attached._sock.sendall.call_args.args[0])
        self.assertEqual([entry["name"] for entry in job["entries"]], ["1.1.1.1"])
        attached._sock.shutdown.assert_called_once_with(socket.SHUT_WR)
        attached._response.close.assert_called_once()
        self.container.remove.assert_called_once_with(force=True)
        self.assertEqual(result.warnings, ["looked up"])
