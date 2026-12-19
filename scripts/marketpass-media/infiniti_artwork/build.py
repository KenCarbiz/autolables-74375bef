"""Regenerate every output of the INFINITI artwork and evidence lane, in dependency order. Writes only under out/infiniti-artwork/."""
import sys

import building_direction
import calibration_mock_proofs
import commissioning_package
import calibration_prompt
import configuration_batch
import evidence_intake
import first_image_checklist
import hidpi_pair_records
import first_candidate_packet
import first_candidate_qc
import native_output_alternatives
import prompt_acceptance_packet

STEPS = (building_direction, calibration_prompt, evidence_intake, configuration_batch, native_output_alternatives, calibration_mock_proofs,
         first_candidate_qc, first_candidate_packet, first_image_checklist, hidpi_pair_records, prompt_acceptance_packet,
         commissioning_package)


def main():
    return max(m.main([]) for m in STEPS)


if __name__ == "__main__":
    sys.exit(main())
