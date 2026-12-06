<?php
// SPDX-License-Identifier: GPL-3.0-or-later
namespace local_dokimos\form;
defined('MOODLE_INTERNAL') || die();
require_once($CFG->libdir . '/formslib.php');

final class accommodation_form extends \moodleform {
    protected function definition() {
        $m = $this->_form;
        $m->addElement('hidden', 'quizid', $this->_customdata['quizid']);
        $m->setType('quizid', PARAM_INT);
        $m->addElement('header', 'header', 'Accessibility accommodation');
        $m->addElement('static', 'notice', '',
            'Grant a participant an alternative non-proctored attempt. Do not enter health information. Extra time is configured separately using Moodle user/group overrides.');
        $m->addElement('text', 'userid', 'Enrolled participant user ID');
        $m->setType('userid', PARAM_INT);
        $m->addRule('userid', null, 'required');
        $m->addElement('date_time_selector', 'expires', 'Expires', ['optional' => true]);
        $m->addElement('advcheckbox', 'remove', 'Remove this accommodation instead');
        $this->add_action_buttons(true, 'Save accommodation');
    }
}
