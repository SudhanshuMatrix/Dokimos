<?php
// SPDX-License-Identifier: GPL-3.0-or-later
namespace local_dokimos\form;
defined('MOODLE_INTERNAL') || die();
require_once($CFG->libdir . '/formslib.php');

final class policy_form extends \moodleform {
    protected function definition() {
        $m = $this->_form;
        $m->addElement('hidden', 'quizid', $this->_customdata['quizid']);
        $m->setType('quizid', PARAM_INT);
        $m->addElement('header', 'policyheader', 'Examination proctoring policy');
        $m->addElement('static', 'notice', '', get_string('notice', 'local_dokimos'));
        foreach ([
            'enabled' => 'Require Dokimos for this examination',
            'requirecamera' => 'Require on-device camera monitoring',
            'securewindow' => get_string('unlockui_securewindow', 'local_dokimos'),
            'blockclipboard' => 'Restrict copy and paste in examination pages',
        ] as $field => $label) {
            $m->addElement('advcheckbox', $field, $label);
        }
        $m->addElement('static', 'browsernotice', '', get_string('unlockui_browsernotice', 'local_dokimos'));
        $m->addElement('static', 'fixedlocklimits', get_string('unlockui_fixedlimitslabel', 'local_dokimos'),
            get_string('unlockui_fixedlimits', 'local_dokimos'));
        $m->addElement('static', 'lockingnotice', '', get_string('unlockui_locknotice', 'local_dokimos'));
        foreach ([
            'faceabsenceseconds' => 'Face absence threshold (seconds, 1–300)',
            'multiplefaceseconds' => 'Multiple faces threshold (seconds, 1–300)',
            'headposeseconds' => 'Head deviation threshold (seconds, 1–300)',
            'maxroll' => 'Head roll threshold (degrees, 10–90)',
            'maxoffset' => 'Nose offset threshold (% of face width, 5–100)',
            'warningsbeforeflag' => get_string('unlockui_reviewthreshold', 'local_dokimos'),
            'retentiondays' => 'Metadata retention after examination closure (days, 1–365)',
        ] as $field => $label) {
            $m->addElement('text', $field, $label, ['size' => 5]);
            $m->setType($field, PARAM_INT);
            $m->addRule($field, null, 'required');
        }
        $m->addElement('text', 'consentversion', 'Privacy notice version', ['size' => 20, 'maxlength' => 40]);
        $m->setType('consentversion', PARAM_ALPHANUMEXT);
        $m->addRule('consentversion', null, 'required');
        $m->addElement('static', 'timingnotice', '',
            'Configure examination windows, time limits, access codes, grading, navigation and extra time using Moodle quiz settings and overrides. Existing Dokimos sessions retain their accepted monitoring policy. No AI event automatically changes a grade.');
        $this->add_action_buttons(true, 'Save policy');
    }
}
