"""Regenerate every output of the INFINITI artwork and evidence lane, in dependency order. Writes only under out/infiniti-artwork/."""
import sys

import building_direction
import calibration_mock_proofs
import calibration_prompt
import configuration_batch
import evidence_intake
import native_output_alternatives

STEPS = (building_direction, calibration_prompt, evidence_intake, configuration_batch, native_output_alternatives, calibration_mock_proofs)


def main():
    return max(m.main([]) for m in STEPS)


if __name__ == "__main__":
    sys.exit(main())
