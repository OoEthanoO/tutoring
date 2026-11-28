"use client";

import { useEffect, useState } from "react";

export default function HelpMenu() {
    const [contactEmail, setContactEmail] = useState("yanlearnorg@gmail.com");

    useEffect(() => {
        fetch("/api/settings/contact-email")
            .then((res) => res.json())
            .then((data) => {
                if (data.contact_email) setContactEmail(data.contact_email);
            })
            .catch((err) => console.error(err));
    }, []);
    return (
        <section className="space-y-6 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6">
            <header className="space-y-1">
                <p className="text-xs font-semibold uppercase tracking-[0.2em] text-[var(--muted)]">
                    Support
                </p>
                <h2 className="text-lg font-semibold text-[var(--foreground)]">
                    How to enroll in a course
                </h2>
            </header>

            <div className="space-y-3">
                <p className="text-sm font-semibold text-[var(--foreground)]">
                    Video Walkthrough
                </p>
                <div className="overflow-hidden rounded-xl border border-[var(--border)]">
                    <video
                        controls
                        playsInline
                        preload="metadata"
                        style={{ display: "block", width: "100%", height: "auto" }}
                    >
                        <source src="/images/help/enroll-walkthrough.mp4" type="video/mp4" />
                        <source src="/images/help/enroll-walkthrough.mov" type="video/quicktime" />
                        Your browser does not support the video tag.
                    </video>
                </div>
            </div>

            <div className="space-y-8">
                {/* Step 1 */}
                <div className="space-y-3">
                    <p className="text-sm font-semibold text-[var(--foreground)]">
                        Step 1: Create an Account
                    </p>
                    <p className="text-sm text-[var(--foreground)] leading-relaxed">
                        Click <span className="font-semibold text-[var(--foreground)]">&quot;Sign in&quot;</span> in the upper right corner to register a new account or use an existing one.
                        <span className="block mt-2 text-xs text-[var(--muted)] italic">
                            Note: If a parent is registering for multiple children, please use separate accounts for each child. Each student must have their own account.
                        </span>
                    </p>
                </div>

                {/* Step 2 */}
                <div className="space-y-3">
                    <p className="text-sm font-semibold text-[var(--foreground)]">
                        Step 2: Choose and Enroll
                    </p>
                    <p className="text-sm text-[var(--foreground)] leading-relaxed">
                        Open the <span className="font-semibold text-[var(--foreground)]">&quot;Courses&quot;</span> tab. You can search, or filter by subject and by courses with spots available. Click on the course card you are interested in. This will open the course details page where you can review the tutor, schedule, and course details.
                    </p>
                    <p className="text-sm text-[var(--foreground)] leading-relaxed">
                        Inside the course details page, follow these steps:
                    </p>
                    <ul className="list-disc list-outside text-sm text-[var(--foreground)] space-y-2 pl-5">
                        <li>
                            If the course requires a donation, click <span className="font-semibold text-[var(--foreground)]">&quot;Open Donation Link&quot;</span> to make your course donation.
                        </li>
                        <li>
                            If it is a <span className="font-semibold text-[var(--foreground)]">paid course</span>, there is no donation. Send the course fee directly to the tutor using the payment details shown, then tick <span className="font-semibold text-[var(--foreground)]">&quot;I have sent the payment to the tutor&quot;</span>. The fee goes to the tutor, not to YanLearn and not to SickKids, and the tutor confirms that it arrived before your request is reviewed.
                        </li>
                        <li>
                            Fill out the <span className="font-semibold text-[var(--foreground)]">Student Application Form</span> embedded below.
                        </li>
                        <li>
                            Once all steps are complete, click <span className="font-semibold text-[var(--foreground)]">&quot;Submit Enrollment Request&quot;</span>.
                        </li>
                    </ul>
                </div>

                {/* Step 3 */}
                <div className="space-y-3">
                    <p className="text-sm font-semibold text-[var(--foreground)]">
                        Step 3: Track Status
                    </p>
                    <p className="text-sm text-[var(--foreground)] leading-relaxed">
                        After submitting, navigate to <span className="font-semibold text-[var(--foreground)]">&quot;My enrollments&quot;</span>. Your registration will show as <span className="font-semibold text-amber-600">&quot;Under Review&quot;</span> while our founder reviews your application. You will receive an email notification upon approval or rejection.
                    </p>
                    <p className="text-sm text-[var(--foreground)] leading-relaxed">
                        Once approved, <span className="font-semibold text-[var(--foreground)]">check your email for instructions on how to attend your classes</span>. You must also <span className="font-semibold text-[var(--foreground)]">connect to Discord</span> to participate — see the instructions below.
                    </p>
                    <p className="text-sm text-[var(--foreground)] leading-relaxed">
                        When a course ends, a short, optional feedback form appears at the top of <span className="font-semibold text-[var(--foreground)]">&quot;My enrollments&quot;</span> for 30 days, and we send one email about it. Every question is optional. Your tutor sees your answers without your name; YanLearn&apos;s leadership sees your name, so we can follow up if something went wrong.
                    </p>
                </div>

                {/* Discord Section */}
                <div className="space-y-4 rounded-xl border border-[var(--border)] bg-[var(--surface-muted)] px-5 py-5">
                    <header className="space-y-1">
                        <p className="text-xs font-bold uppercase tracking-[0.2em] text-[var(--muted)]">
                            Community
                        </p>
                        <h3 className="text-base font-semibold text-[var(--foreground)]">
                            Join our Discord
                        </h3>
                    </header>
                    <p className="text-sm text-[var(--foreground)] leading-relaxed">
                        We use Discord for essential communication between tutors and students. To join:
                    </p>
                    <ol className="list-decimal list-outside text-sm text-[var(--foreground)] space-y-1 pl-5">
                        <li>Click your <span className="font-semibold">Profile Card</span> (upper right).</li>
                        <li>Select <span className="font-semibold">Connect Discord</span>.</li>
                        <li>Follow the prompts to authorize and join.</li>
                    </ol>
                    <p className="text-sm text-[var(--foreground)] leading-relaxed">
                        If you opened YanLearn from inside WeChat (or another chat app), connecting does not work there. Tap <span className="font-semibold">···</span> at the top right, choose <span className="font-semibold">Open in Browser</span>, then sign in and connect in Safari or Chrome.
                    </p>
                    <p lang="zh-Hans" className="text-sm text-[var(--foreground)] leading-relaxed">
                        如果您是在微信（或其他聊天软件）里打开 YanLearn 的，在那里无法连接 Discord。请点击右上角的 ···，选择“在浏览器打开”，然后在 Safari 或 Chrome 中登录并连接。
                    </p>
                </div>

                <div className="space-y-3 pt-4 border-t border-[var(--border)]">
                    <p className="text-sm font-semibold text-[var(--foreground)]">
                        Still need help?
                    </p>
                    <p className="text-sm text-[var(--foreground)]">
                        Email us at{" "}
                        <a
                            href={`mailto:${contactEmail}`}
                            className="font-semibold text-[var(--foreground)] underline decoration-2 decoration-[var(--border)] underline-offset-4 hover:decoration-[var(--foreground)] transition-all"
                        >
                            {contactEmail}
                        </a>
                    </p>
                </div>
            </div>
        </section>
    );
}
